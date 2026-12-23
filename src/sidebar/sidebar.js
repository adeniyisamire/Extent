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
  attachScreen: $('attachScreen'),
  pageHint: $('pageHint'),
  editProject: $('editProjectBtn'),
  form: $('projectForm'),
};

let state = {
  projects: [],
  activeId: null,
  history: [], // [{role,content,ts}]
  busy: false,
};

const MAX_TURNS_SENT = 20;

function sendToWorker(message) {
  return chrome.runtime.sendMessage(message).catch((e) => ({ ok: false, error: e.message }));
}

const STARTERS = [
  ['Summarize this page', 'Summarize this page in a few short points.'],
  ['Explain it simply', 'Explain what this page says in simple words.'],
  ['What should I do next?', 'Based on this page and my project, what should I do next?'],
];

/** Send a chat request; onToken gets text as it arrives. Returns the result and a stop(). */
function startChat(payload, onToken) {
  const port = chrome.runtime.connect({ name: 'chat' });
  let text = '', finish;
  const result = new Promise((r) => (finish = r));
  port.onMessage.addListener((m) => {
    if (m.token) { text += m.token; onToken(text); return; }
    finish(m.done ? { ok: true, ...m } : { ok: false, error: m.error, text });
    port.disconnect();
  });
  port.onDisconnect.addListener(() => finish({ ok: false, error: 'The connection was interrupted. Try again.', text }));
  port.postMessage(payload);
  return { result, stop: () => { finish({ ok: Boolean(text), stopped: true, text, error: 'Stopped.' }); port.disconnect(); } };
}

// ---- Rendering ------------------------------------------------------------
function render() {
  els.messages.innerHTML = '';
  if (state.history.length === 0) {
    const d = document.createElement('div');
    d.className = 'starters';
    const p = document.createElement('p');
    p.textContent = 'Ask anything, or start with this page:';
    d.append(p, ...STARTERS.map(([label, prompt]) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', () => { els.attachPage.checked = true; els.input.value = prompt; send(); });
      return b;
    }));
    els.messages.appendChild(d);
    return;
  }
  for (const m of state.history) {
    const div = document.createElement('div');
    div.className = 'msg ' + (m.role === 'user' ? 'user' : m.role === 'assistant' ? 'ai' : 'error');
    div.textContent = m.content;
    els.messages.appendChild(div);
    if (m.role === 'assistant') {
      const c = document.createElement('button');
      c.className = 'copy';
      c.textContent = 'Copy';
      c.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(m.content); c.textContent = 'Copied'; } catch { c.textContent = "Couldn't copy"; }
      });
      els.messages.appendChild(c);
    }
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
  els.editProject.hidden = !state.activeId;
}

async function switchProject(id) {
  state.activeId = id || null;
  els.editProject.hidden = !state.activeId;
  await setActiveProjectId(state.activeId);
  state.history = await getConversation(state.activeId);
  render();
}

let editingId = null;
function openProjectForm(project) {
  editingId = project?.id || null;
  $('pfName').value = project?.name || '';
  $('pfGoal').value = project?.goal || '';
  $('pfNotes').value = project?.notes || '';
  els.form.hidden = false;
  $('pfName').focus();
}
async function submitProject(e) {
  e.preventDefault();
  const name = $('pfName').value.trim();
  if (!name) return;
  const fields = { name, goal: $('pfGoal').value.trim(), notes: $('pfNotes').value.trim(), updatedAt: Date.now() };
  state.projects = await getProjects(); // another tab may have changed them
  let p = state.projects.find((x) => x.id === editingId);
  const isNew = !p;
  if (isNew) state.projects.push((p = newProject(name)));
  Object.assign(p, fields);
  await saveProjects(state.projects);
  els.form.hidden = true;
  if (isNew) await switchProject(p.id);
  fillProjectSelect();
}

// ---- Sending --------------------------------------------------------------
let stopChat = null;
async function send() {
  const text = els.input.value.trim();
  if (!text || state.busy) return;
  state.busy = true;
  els.projectSelect.disabled = els.newProject.disabled = true; // the reply belongs to this project
  els.send.textContent = 'Stop';
  let stopped = false;
  stopChat = () => (stopped = true);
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

  let image = null;
  if (els.attachScreen.checked) {
    els.status.textContent = 'Looking at your screen…';
    const r = await sendToWorker({ type: 'CAPTURE_SCREEN' });
    if (r?.ok) image = r.image;
    else els.pageHint.textContent = r?.error || 'Could not see the screen.';
  }

  els.status.textContent = 'Thinking…';
  showTyping(true);

  const payload = {
    project: activeProject(),
    pageContext,
    image,
    messages: state.history
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-MAX_TURNS_SENT)
      .map((m) => ({ role: m.role, content: m.content })),
  };

  let res = { ok: false, error: 'Stopped.' };
  if (!stopped) {
    const chat = startChat(payload, (text) => {
      const box = $('__typing');
      if (!box) return;
      const atEnd = els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight < 60;
      box.textContent = text;
      els.status.textContent = '';
      if (atEnd) els.messages.scrollTop = els.messages.scrollHeight;
    });
    stopChat = chat.stop;
    res = await chat.result;
  }
  if (!res.ok && res.text) state.history.push({ role: 'assistant', content: res.text, ts: Date.now() }); // keep a partial answer
  showTyping(false);
  els.status.textContent = '';

  if (res?.ok) {
    state.history.push({ role: 'assistant', content: res.text, ts: Date.now() });
    els.meta.textContent =
      res.stopped ? 'Stopped' : `${res.model}` + (res.fellBack ? ' (your main provider failed, so this one answered)' : '');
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
  els.projectSelect.disabled = els.newProject.disabled = false;
  els.send.textContent = 'Send';
  stopChat = null;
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
  const needsKey = Object.fromEntries((r?.providers || []).map((p) => [p.id, p.needsKey]));
  const anyEnabled = Object.entries(r?.settings?.providers || {})
    .some(([id, p]) => p.enabled && (p.hasKey || !needsKey[id]));
  if (!anyEnabled) {
    els.status.textContent = 'No AI connected yet. Open Settings to add one.';
  }
}

// ---- Wire up --------------------------------------------------------------
function bind() {
  els.send.addEventListener('click', () => (state.busy ? stopChat?.() : send()));
  els.input.addEventListener('input', autoGrow);
  els.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
  els.projectSelect.addEventListener('change', (e) => switchProject(e.target.value));
  els.newProject.addEventListener('click', () => openProjectForm(null));
  els.editProject.addEventListener('click', () => openProjectForm(activeProject()));
  els.form.addEventListener('submit', submitProject);
  $('pfCancel').addEventListener('click', () => (els.form.hidden = true));
  els.settings.addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html') }));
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
  await watchTasks();
}

// Icons on the page queue a task for this tab; run it when it arrives.
async function watchTasks() {
  const { tabId } = await sendToWorker({ type: 'GET_TAB_ID' });
  if (tabId == null) return;
  const key = `task.${tabId}`;
  const take = async () => {
    const task = (await chrome.storage.session.get(key))[key];
    if (!task || state.busy) return;
    await chrome.storage.session.remove(key);
    if (task === 'read-screen') {
      els.attachPage.checked = els.attachScreen.checked = true;
      els.input.value = 'Read my screen. Tell me what I am looking at, and answer any question on it.';
      await send();
    }
  };
  chrome.storage.session.onChanged.addListener((c) => { if (c[key]?.newValue) take(); });
  await take();
}

// Settings changed in another tab: refresh the theme and provider notice.
chrome.storage.local.onChanged.addListener((c) => {
  if (c['extent.settings']) { els.status.textContent = ''; applyTheme(); }
});

init();
