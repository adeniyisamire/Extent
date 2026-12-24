// storage.js — single source of truth for persisted state.
//
// All data lives in chrome.storage.local. Note on key safety:
//   chrome.storage.local is NOT readable by arbitrary web-page scripts.
//   The service worker also locks it (setAccessLevel) so content scripts can't
//   read it either. The worker makes every chat call; the settings page reads
//   keys to edit them and to list models; the sidebar gets a redacted copy.
//
// Projects and conversations are changed only by the service worker, one change
// at a time, so two open tabs can never overwrite each other. Pages read freely.

export const KEYS = {
  SETTINGS: 'extent.settings',
  PROJECTS: 'extent.projects',
  ACTIVE_PROJECT: 'extent.activeProjectId',
  CONVO_PREFIX: 'extent.convo.', // + projectId
};

export const DEFAULT_SETTINGS = {
  theme: 'system', // 'system' | 'light' | 'dark'
  activeProvider: 'openai',
  fallbackOrder: ['openai', 'anthropic', 'gemini', 'ollama'],
  fallback: true, // try the other providers if the main one fails
  showDock: true, // buttons on the page
  dockStyle: 'circles', // 'circles' | 'tab'
  showSelectionBar: true, // toolbar when text is selected
  providers: {
    openai: {
      enabled: false,
      apiKey: '',
      model: 'gpt-5.6-terra',
      models: ['gpt-5.6-terra', 'gpt-5.6-sol', 'gpt-5.6-luna'],
    },
    anthropic: {
      enabled: false,
      apiKey: '',
      model: 'claude-sonnet-5-6',
      models: ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5'],
    },
    gemini: {
      enabled: false,
      apiKey: '',
      model: 'gemini-3.6-flash',
      models: ['gemini-3.6-flash', 'gemini-3.5-flash-lite'],
    },
    ollama: {
      enabled: false,
      endpoint: 'http://localhost:11434',
      model: 'gemma3:4b', // small, and can see images
      models: ['gemma3:4b', 'qwen3.5:4b', 'llama3.1'],
    },
  },
};

// Defaults shipped in v0.1 that are out of date. Saved copies are upgraded.
const OLD_MODELS = new Set([
  'gpt-4o-mini', 'gpt-4o', 'o3-mini', 'claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest',
  'gemini-1.5-flash', 'gemini-1.5-pro',
]);

function deepMerge(base, override) {
  if (Array.isArray(base)) return override ?? base;
  if (typeof base === 'object' && base !== null) {
    const out = { ...base };
    if (override && typeof override === 'object') {
      for (const k of Object.keys(override)) {
        out[k] = deepMerge(base[k], override[k]);
      }
    }
    return out;
  }
  return override ?? base;
}

export async function getSettings() {
  const raw = await chrome.storage.local.get(KEYS.SETTINGS);
  const s = deepMerge(DEFAULT_SETTINGS, raw[KEYS.SETTINGS] || {});
  for (const [id, def] of Object.entries(DEFAULT_SETTINGS.providers)) {
    if (OLD_MODELS.has(s.providers[id].model)) s.providers[id].model = def.model;
    s.providers[id].models = def.models;
  }
  return s;
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ [KEYS.SETTINGS]: settings });
}

/** Settings with every apiKey redacted — safe to hand to the sidebar UI. */
export function redactSettings(settings) {
  const clone = JSON.parse(JSON.stringify(settings));
  for (const id of Object.keys(clone.providers || {})) {
    if ('apiKey' in clone.providers[id]) {
      clone.providers[id].hasKey = Boolean(clone.providers[id].apiKey);
      clone.providers[id].apiKey = '';
    }
  }
  return clone;
}

// ---- Projects and conversations -------------------------------------------
// project: { id, name, goal, notes, saved: [{id,text,url,title,ts}], createdAt, updatedAt }
// message: { id, role: 'user'|'assistant'|'error', content, ts, ...details }
const MAX_MESSAGES = 400;
const MAX_SAVED = 200;

export const convoKey = (projectId) => KEYS.CONVO_PREFIX + (projectId || '_scratch');
export const newId = (prefix = '') => prefix + crypto.randomUUID().replaceAll('-', '').slice(0, 14);
const read = async (key, fallback) => (await chrome.storage.local.get(key))[key] ?? fallback;

export const getProjects = () => read(KEYS.PROJECTS, []);
export const getActiveProjectId = () => read(KEYS.ACTIVE_PROJECT, null);
export const setActiveProjectId = (id) => chrome.storage.local.set({ [KEYS.ACTIVE_PROJECT]: id || null });
export const getConversation = (projectId) => read(convoKey(projectId), []);

// One change at a time. Service worker only.
let queue = Promise.resolve();
const change = (key, fallback, fn) => (queue = queue.catch(() => {}).then(async () => {
  const value = await read(key, fallback);
  const next = await fn(value);
  await chrome.storage.local.set({ [key]: next });
  return next;
}));
const changeProject = (id, fn) => change(KEYS.PROJECTS, [], (all) => {
  const p = all.find((x) => x.id === id);
  if (!p) throw new Error('That project no longer exists.');
  fn(p);
  p.updatedAt = Date.now();
  return all;
});

export const db = {
  async saveProject({ id, name, goal = '', notes = '' }) {
    name = String(name || '').trim().slice(0, 80);
    if (!name) throw new Error('Give the project a name.');
    const fields = { name, goal: String(goal).trim().slice(0, 1_000), notes: String(notes).trim().slice(0, 20_000) };
    if (id) { await changeProject(id, (p) => Object.assign(p, fields)); return id; }
    const now = Date.now();
    const p = { id: newId('p_'), ...fields, saved: [], createdAt: now, updatedAt: now };
    await change(KEYS.PROJECTS, [], (all) => [...all, p]);
    return p.id;
  },
  async deleteProject(id) {
    await change(KEYS.PROJECTS, [], (all) => all.filter((p) => p.id !== id));
    await chrome.storage.local.remove(convoKey(id));
    if ((await getActiveProjectId()) === id) await setActiveProjectId(null);
  },
  keep: (id, { text, url = '', title = '' }) => changeProject(id, (p) => {
    text = String(text).trim().slice(0, 4_000);
    if (!text) throw new Error('Nothing to save.');
    p.saved = [...(p.saved || []).filter((s) => s.text !== text), { id: newId('s_'), text, url, title: title.slice(0, 200), ts: Date.now() }].slice(-MAX_SAVED);
  }),
  unkeep: (id, savedId) => changeProject(id, (p) => { p.saved = (p.saved || []).filter((s) => s.id !== savedId); }),
  append: (projectId, message) => change(convoKey(projectId), [], (all) => [...all, { id: newId('m_'), ts: Date.now(), ...message }].slice(-MAX_MESSAGES)),
  /** Removes trailing errors, so that a retry replaces them. */
  dropErrors: (projectId) => change(convoKey(projectId), [], (all) => {
    let end = all.length;
    while (end && all[end - 1].role === 'error') end--;
    return all.slice(0, end);
  }),
  clear: (projectId) => change(convoKey(projectId), [], () => []),

  /** Adds the projects and chats of a backup. Settings and keys are left alone. */
  async restore(backup) {
    const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
    const time = (v) => (Number.isFinite(v) ? v : Date.now());
    const projects = (Array.isArray(backup?.[KEYS.PROJECTS]) ? backup[KEYS.PROJECTS] : [])
      .filter((p) => /^p_\w+$/.test(p?.id) && typeof p.name === 'string')
      .map((p) => ({
        id: p.id, name: text(p.name, 80) || 'Untitled project', goal: text(p.goal, 1_000), notes: text(p.notes, 20_000),
        saved: (Array.isArray(p.saved) ? p.saved : []).filter((s) => typeof s?.text === 'string').slice(-MAX_SAVED)
          .map((s) => ({ id: newId('s_'), text: text(s.text, 4_000), url: /^https?:/.test(s.url) ? s.url : '', title: text(s.title, 200), ts: time(s.ts) })),
        createdAt: time(p.createdAt), updatedAt: time(p.updatedAt),
      }));
    const chats = Object.entries(backup || {}).filter(([k, v]) => /^extent\.convo\.\w+$/.test(k) && Array.isArray(v));
    if (!projects.length && !chats.length) throw new Error("This file isn't an Extent backup, or it is empty.");
    await change(KEYS.PROJECTS, [], (all) => {
      const ids = new Set(projects.map((p) => p.id));
      return [...all.filter((p) => !ids.has(p.id)), ...projects];
    });
    for (const [key, messages] of chats) {
      const clean = messages.filter((m) => ['user', 'assistant'].includes(m?.role) && typeof m.content === 'string')
        .map((m) => ({ id: text(m.id, 40) || newId('m_'), role: m.role, content: m.content, ts: time(m.ts) }));
      // Merge with what is here, so restoring never loses a newer message.
      await change(key, [], (all) => {
        const has = new Set(all.map((m) => `${m.ts}|${m.role}|${m.content}`));
        return [...all, ...clean.filter((m) => !has.has(`${m.ts}|${m.role}|${m.content}`))].sort((a, b) => a.ts - b.ts).slice(-MAX_MESSAGES);
      });
    }
    return { projects: projects.length, chats: chats.length };
  },
};

export async function exportAll() {
  const all = await chrome.storage.local.get(null);
  delete all['extent.google']; // tied to this browser
  if (all[KEYS.SETTINGS]) all[KEYS.SETTINGS] = redactSettings(all[KEYS.SETTINGS]);
  return all;
}
