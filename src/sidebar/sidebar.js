// sidebar.js — the chat UI. Privileged extension page: it reads projects and
// conversation history directly, but gets AI settings only in key-redacted
// form (GET_SETTINGS_PUBLIC) and never touches API keys. All model calls go
// through the service worker.

import {
  getProjects,
  saveProjects,
  getActiveProjectId,
  setActiveProjectId,
  newProject,
  getConversation,
  saveConversation,
} from '../common/storage.js';

const $ = (id) => document.getElementById(id);
const els = {
  messages: $('messages'),
  input: $('input'),
  send: $('sendBtn'),
  status: $('status'),
  meta: $('meta'),
  projectSelect: $('projectSelect'),
  newProject: $('newProjectBtn'),
  settings: $('settingsBtn'),
  close: $('closeBtn'),
  attachPage: $('attachPage'),
  pageHint: $('pageHint'),
};

let state = {
  projects: [],
  activeId: null,
  history: [], // [{role,content,ts}]
  busy: false,
};

const MAX_TURNS_SENT = 20;

function sendToWorker(message) {
  return new Promise((resolve) => chrome.runtime.sendMessage(message, resolve));
}

// ---- Rendering ------------------------------------------------------------
function render() {
  els.messages.innerHTML = '';
  if (state.history.length === 0) {
    const d = document.createElement('div');
    d.className = 'empty';
    d.textContent =
      'Ask anything. Toggle “Use this page as context” to let Extent read the current page. Pick or create a project to keep context separate.';
    els.messages.appendChild(d);
    return;
  }
  for (const m of state.history) {
    const div = document.createElement('div');
    div.className = 'msg ' + (m.role === 'user' ? 'user' : m.role === 'assistant' ? 'ai' : 'error');
    div.textContent = m.content;
    els.messages.appendChild(div);
  }
  els.messages.scrollTop = els.messages.scrollHeight;
}

function showTyping(on) {
  if (on) {
    const div = document.createElement('div');
    div.className = 'msg ai';
    div.id = '__typing';
    div.innerHTML = '<span class="typing"><span></span><span></span><span></span></span>';
    els.messages.appendChild(div);
    els.messages.scrollTop = els.messages.scrollHeight;
  } else {
    document.getElementById('__typing')?.remove();
  }
}

// ---- Projects -------------------------------------------------------------
function activeProject() {
  return state.projects.find((p) => p.id === state.activeId) || null;
}

function fillProjectSelect() {
  els.projectSelect.innerHTML = '';
  const scratch = document.createElement('option');
  scratch.value = '';
  scratch.textContent = 'No project';
  els.projectSelect.appendChild(scratch);
  for (const p of state.projects.filter((p) => !p.archived)) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.name;
    els.projectSelect.appendChild(o);
  }
  els.projectSelect.value = state.activeId || '';
}

async function switchProject(id) {
  state.activeId = id || null;
  await setActiveProjectId(state.activeId);
  state.history = await getConversation(state.activeId);
  render();
}

async function createProject() {
  const name = prompt('New project name:');
  if (!name) return;
  const p = newProject(name.trim());
  state.projects.push(p);
  await saveProjects(state.projects);
  fillProjectSelect();
  await switchProject(p.id);
}

// ---- Sending --------------------------------------------------------------
async function send() {
  const text = els.input.value.trim();
  if (!text || state.busy) return;
  state.busy = true;
  els.send.disabled = true;
  els.input.value = '';
  autoGrow();

  state.history.push({ role: 'user', content: text, ts: Date.now() });
  render();
  await persist();

  let pageContext = null;
  if (els.attachPage.checked) {
    els.status.textContent = 'Reading the page…';
    const r = await sendToWorker({ type: 'GET_PAGE_CONTEXT' });
    if (r?.ok) pageContext = r.context;
    else els.pageHint.textContent = r?.error || 'Page context unavailable.';
  }

  els.status.textContent = 'Thinking…';
  showTyping(true);

  const payload = {
    type: 'CHAT',
    project: activeProject(),
    pageContext,
    messages: state.history
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-MAX_TURNS_SENT)
      .map((m) => ({ role: m.role, content: m.content })),
  };

  const res = await sendToWorker(payload);
  showTyping(false);
  els.status.textContent = '';

  if (res?.ok) {
    state.history.push({ role: 'assistant', content: res.text, ts: Date.now() });
    els.meta.textContent =
      `${res.provider} · ${res.model}` + (res.fellBack ? ' · (fell back from your primary provider)' : '');
  } else {
    state.history.push({
      role: 'error',
      content: (res?.error || 'Request failed.') + '',
      ts: Date.now(),
    });
    els.meta.textContent = '';
  }
  render();
  await persist();

  state.busy = false;
  els.send.disabled = false;
  els.input.focus();
}

async function persist() {
  await saveConversation(state.activeId, state.history);
}

// ---- Input UX -------------------------------------------------------------
function autoGrow() {
  els.input.style.height = 'auto';
  els.input.style.height = Math.min(els.input.scrollHeight, 140) + 'px';
}

// ---- Theme ----------------------------------------------------------------
async function applyTheme() {
  const r = await sendToWorker({ type: 'GET_SETTINGS_PUBLIC' });
  const theme = r?.settings?.theme || 'system';
  document.body.setAttribute('data-theme', theme);
  const anyEnabled =
    r?.settings &&
    Object.values(r.settings.providers || {}).some((p) => p.enabled && (p.hasKey || !p.needsKey));
  if (!anyEnabled) {
    els.status.textContent = 'No provider configured yet — open Settings (⚙) to add one.';
  }
}

// ---- Wire up --------------------------------------------------------------
function bind() {
  els.send.addEventListener('click', send);
  els.input.addEventListener('input', autoGrow);
  els.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
  els.projectSelect.addEventListener('change', (e) => switchProject(e.target.value));
  els.newProject.addEventListener('click', createProject);
  els.settings.addEventListener('click', () => chrome.runtime.openOptionsPage());
  els.close.addEventListener('click', () => parent.postMessage({ __extent: 'close' }, '*'));
  els.attachPage.addEventListener('change', async () => {
    if (els.attachPage.checked) {
      const r = await sendToWorker({ type: 'GET_PAGE_CONTEXT' });
      els.pageHint.textContent = r?.ok ? `“${(r.context.title || '').slice(0, 40)}”` : r?.error || '';
    } else {
      els.pageHint.textContent = '';
    }
  });
}

async function init() {
  bind();
  await applyTheme();
  state.projects = await getProjects();
  state.activeId = await getActiveProjectId();
  fillProjectSelect();
  state.history = await getConversation(state.activeId);
  render();
  els.input.focus();
}

init();
