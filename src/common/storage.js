// storage.js — single source of truth for persisted state.
//
// All data lives in chrome.storage.local. Note on key safety:
//   chrome.storage.local is NOT readable by arbitrary web-page scripts.
//   Only extension contexts (service worker, sidebar, options) can read it.
//   API keys therefore never touch the host page. The service worker is the
//   ONLY context that reads keys to make network calls; the sidebar requests
//   a key-stripped copy of settings via the GET_SETTINGS_PUBLIC message.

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
  proactive: false,
  providers: {
    openai: {
      enabled: false,
      apiKey: '',
      model: 'gpt-4o-mini',
      models: ['gpt-4o-mini', 'gpt-4o', 'o3-mini'],
    },
    anthropic: {
      enabled: false,
      apiKey: '',
      model: 'claude-3-5-sonnet-latest',
      models: ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'],
    },
    gemini: {
      enabled: false,
      apiKey: '',
      model: 'gemini-1.5-flash',
      models: ['gemini-1.5-flash', 'gemini-1.5-pro'],
    },
    ollama: {
      enabled: false,
      endpoint: 'http://localhost:11434',
      model: 'llama3.1',
      models: ['llama3.1', 'qwen2.5', 'mistral'],
    },
  },
};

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
  return deepMerge(DEFAULT_SETTINGS, raw[KEYS.SETTINGS] || {});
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
