// storage.js — single source of truth for persisted state.
//
// All data lives in chrome.storage.local. Note on key safety:
//   chrome.storage.local is NOT readable by arbitrary web-page scripts.
//   The service worker also locks it (setAccessLevel) so content scripts can't
//   read it either. The worker makes every chat call; the settings page reads
//   keys to edit them and to list models; the sidebar gets a redacted copy.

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
  showDock: true, // on-page icons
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
      model: 'llama3.1',
      models: ['llama3.1', 'qwen2.5', 'mistral'],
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

// ---- Projects -------------------------------------------------------------

export async function getProjects() {
  const raw = await chrome.storage.local.get(KEYS.PROJECTS);
  return raw[KEYS.PROJECTS] || [];
}

export async function saveProjects(projects) {
  await chrome.storage.local.set({ [KEYS.PROJECTS]: projects });
}

export async function getActiveProjectId() {
  const raw = await chrome.storage.local.get(KEYS.ACTIVE_PROJECT);
  return raw[KEYS.ACTIVE_PROJECT] || null;
}

export async function setActiveProjectId(id) {
  await chrome.storage.local.set({ [KEYS.ACTIVE_PROJECT]: id });
}

export function newProject(name) {
  const now = Date.now();
  return {
    id: 'p_' + now.toString(36) + Math.random().toString(36).slice(2, 7),
    name: name || 'Untitled project',
    goal: '',
    notes: '',
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
}

// ---- Conversations (per project) -----------------------------------------

export async function getConversation(projectId) {
  if (!projectId) projectId = '_scratch';
  const key = KEYS.CONVO_PREFIX + projectId;
  const raw = await chrome.storage.local.get(key);
  return raw[key] || [];
}

export async function saveConversation(projectId, messages) {
  if (!projectId) projectId = '_scratch';
  const key = KEYS.CONVO_PREFIX + projectId;
  // Cap stored history to keep storage bounded.
  const capped = messages.slice(-200);
  await chrome.storage.local.set({ [key]: capped });
}

export async function clearConversation(projectId) {
  if (!projectId) projectId = '_scratch';
  await chrome.storage.local.remove(KEYS.CONVO_PREFIX + projectId);
}

export async function exportAll() {
  const everything = await chrome.storage.local.get(null);
  const safe = JSON.parse(JSON.stringify(everything));
  if (safe[KEYS.SETTINGS]) {
    safe[KEYS.SETTINGS] = redactSettings(safe[KEYS.SETTINGS]);
  }
  return safe;
}
