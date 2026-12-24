// sidebar.js: the conversation. It reads projects and chats from storage and
// follows answers over a port. The service worker makes every change and every
// AI call, and only ever sends this page a copy of the settings without keys.
import { getProjects, getActiveProjectId, getConversation, convoKey, KEYS } from '../common/storage.js';
import { markdown } from '../lib/markdown.js';

const $ = (id) => document.getElementById(id);
const el = (tag, className = '', ...kids) => { const n = document.createElement(tag); n.className = className; n.append(...kids); return n; };
const send = (message) => chrome.runtime.sendMessage(message).catch(() => ({ ok: false, error: 'Extent was updated. Reload this page.' }));

const STARTERS = [
  ['Summarize this page', 'Summarize this page: the main point first, then what matters most.'],
  ['Pull out the facts and figures', 'List the key facts, figures, names and dates on this page.'],
  ['Explain it in plain words', 'Explain this page in plain words to someone new to the subject.'],
];
const NEXT = ['What should I do next?', 'Given this page and the goal of my project, what should I do next?'];
const ATTACH = ['attachPage', 'attachScreen', 'attachMail', 'attachCalendar'];
const SAVE_LIMIT = 4_000;

let projects = [];
let activeId = null;
let history = [];
let ready = true; // an AI is set up
let live = null; // { text, node } while an answer is arriving
let google = {}; // which Google services are connected
let port = null;
let lost = false; // the last question has no answer and none is coming

const project = () => projects.find((p) => p.id === activeId) || null;
const button = (text, onClick, className = '') => {
  const b = el('button', className, text);
  b.type = 'button';
  b.addEventListener('click', () => onClick(b));
  return b;
};
/** Asks for a second press before doing something that can't be undone. */
function confirmPress(b, question, go) {
  if (b.dataset.sure) return go();
  const before = b.textContent;
  b.dataset.sure = '1';
  b.textContent = question;
  setTimeout(() => { delete b.dataset.sure; b.textContent = before; }, 4_000);
}
function flash(b, text) {
  const before = b.dataset.label || (b.dataset.label = b.textContent);
  b.textContent = text;
  setTimeout(() => { b.textContent = before; }, 1_800);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch { // the page may forbid the clipboard inside frames
    const t = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  }
}
const say = (text) => { $('status').textContent = text; };

// ---- Conversation ----------------------------------------------------------
const count = (n, word) => `${n || 'no'} ${word}${n === 1 ? '' : 's'}`;
const days = (from, to) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).formatRange(from, to);
/** The emails and events an answer was given, each a link to the original. */
function itemList(m) {
  const items = (m.basis || []).flatMap((b) => b.items || []);
  if (!items.length) return [];
  return [el('details', 'items', el('summary', '', `Show ${items.length === 1 ? 'it' : `all ${items.length}`}`), el('ul', '', ...items.map((x) => {
    if (!/^https:\/\//.test(x.url)) return el('li', '', x.title);
    return el('li', '', Object.assign(el('a', '', x.title), { href: x.url, target: '_blank', rel: 'noopener noreferrer' }));
  })))];
}
function basisText(m) {
  const parts = (m.basis || []).map((b) => {
    if (b.kind === 'page') return `${b.selection ? 'your selection and ' : ''}${b.partial ? 'parts of ' : ''}“${b.title}”`;
    if (b.kind === 'screen') return 'your screen';
    if (b.kind === 'mail') return `${count(b.items.length, 'email')} from the Gmail search “${b.title}”`;
    if (b.kind === 'calendar') return `${count(b.items.length, 'event')} in your calendar, ${days(b.from, b.to)}`;
    return `project “${b.title}”${b.saved ? ` with ${b.saved} saved ${b.saved === 1 ? 'note' : 'notes'}` : ''}`;
  });
  // Page and screen can be checked by the user, so only they count as grounding.
  const what = parts.length ? `Given ${new Intl.ListFormat('en').format(parts)}.` : 'No page or notes used.';
  const why = m.cut ? ' Cut off at the length limit.' : m.stopped ? ' You stopped it here.' : m.interrupted ? ` Interrupted: ${m.interrupted}` : '';
  const who = m.model ? ` Answered by ${m.model}${m.fellBack ? `, because your main AI failed` : ''}.` : '';
  return what + who + why;
}
function answer(m) {
  const body = el('div', 'text', markdown(m.content));
  const node = el('article', `answer${m.basis?.some((b) => !b.items || b.items.length) ? ' grounded' : ''}`, body);
  if (m.role === 'assistant' && m.basis) node.append(el('p', 'basis', basisText(m)), ...itemList(m));
  node.append(el('div', 'acts',
    button('Copy', async (b) => flash(b, (await copy(m.content)) ? 'Copied' : "Couldn't copy")),
    button('Save', (b) => keep(b, m))));
  return node;
}
async function keep(b, m) {
  if (!project()) return openProject(null, () => keep(b, m));
  const page = m.basis?.find((x) => x.kind === 'page');
  const r = await send({ type: 'KEEP', id: activeId, item: { text: m.content, url: page?.url, title: page?.title } });
  flash(b, !r.ok ? "Couldn't save" : m.content.length > SAVE_LIMIT ? 'Saved the start (it is long)' : 'Saved to project');
}
function trouble(m, isLast) {
  const row = el('div', 'row');
  if (isLast) row.append(button('Try again', () => { lost = false; setLive({ text: '' }); post({ type: 'ASK', projectId: activeId, retry: true }); render(); }, 'btn'));
  if (/settings|key|model/i.test(m.content)) row.append(button('Open Settings', openSettings, 'btn'));
  const node = el('div', 'trouble', el('p', 'problem', m.content));
  if (row.childElementCount) node.append(row);
  return node;
}
function start() {
  const node = el('div', 'start');
  if (!ready) {
    node.append(el('h2', '', 'Connect an AI to begin'),
      el('p', '', 'Extent works with your own OpenAI, Anthropic or Gemini key, or with a free model running on this computer through Ollama.'),
      button('Open Settings', openSettings, 'btn main'));
    return node;
  }
  const p = project();
  node.append(el('h2', '', p ? `Start on ${p.name}` : 'What do you want to know about this page?'),
    el('p', '', p?.goal || 'Turn on Page or Screen below when a question is about what you are looking at. Extent reads nothing until you ask.'));
  for (const [label, prompt] of p ? [...STARTERS, NEXT] : STARTERS) node.append(button(label, () => { attach('attachPage', true); ask(prompt); }, 'starter'));
  if (google.mail) node.append(button('What needs a reply?', () => { only('attachMail'); ask('Which of my unread or recent emails need a reply from me? Say what each one wants and by when.'); }, 'starter'));
  if (google.calendar) node.append(button('What is on today?', () => { only('attachCalendar'); ask('What is on my calendar today, and what should I prepare?'); }, 'starter'));
  return node;
}
function render() {
  const log = $('log');
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  const nodes = history.map((m, i) => (m.role === 'user' ? el('h2', 'ask', m.content)
    : m.role === 'assistant' ? answer(m) : trouble(m, i === history.length - 1)));
  if (live?.text) nodes.push(liveNode());
  if (lost && !live) nodes.push(trouble({ content: 'This answer was interrupted.' }, true));
  log.replaceChildren(...(nodes.length ? nodes : [start()]));
  document.querySelector('.composer').hidden = !ready && !nodes.length;
  if (atEnd) log.scrollTop = nodes.length ? log.scrollHeight : 0;
}
function liveNode() {
  live.node = el('div', 'text', markdown(live.text));
  return el('article', 'answer live', live.node);
}
let painting = false;
function paint() { // at most once per frame, however fast text arrives
  if (painting) return;
  painting = true;
  requestAnimationFrame(() => {
    painting = false;
    if (!live?.text) return;
    const log = $('log');
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    if (live.node?.isConnected) live.node.replaceChildren(markdown(live.text));
    else log.append(liveNode());
    if (atEnd) log.scrollTop = log.scrollHeight;
  });
}
function setLive(run) {
  live = run;
  $('sendBtn').textContent = run ? 'Stop' : 'Ask';
  $('log').setAttribute('aria-busy', String(Boolean(run)));
  if (!run) say('');
}

/** Opens the line to the worker when it is needed. Chrome closes it when the
    worker sleeps; it is reopened at once only if an answer was on its way. */
function post(message) {
  if (!port) connect();
  port.postMessage(message);
}
function connect() {
  port = chrome.runtime.connect({ name: 'chat' });
  port.onMessage.addListener(async (m) => {
    if (m.type === 'state') {
      lost = !m.run && history.at(-1)?.role === 'user';
      setLive(m.run && { text: m.run.text });
      say(m.run?.status || '');
      render();
    }
    if (m.type === 'status') { if (!live) setLive({ text: '' }); say(m.status); }
    if (m.type === 'text') { if (!live) setLive({ text: '' }); live.text += m.text; say(''); paint(); }
    if (m.type === 'refused') { await watch(); say(m.error); if (m.text && !$('input').value) $('input').value = m.text; }
    if (m.type === 'done') { history = await getConversation(activeId); setLive(null); render(); }
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    port = null;
    if (!chrome.runtime?.id) return say('Extent was updated. Reload this page.');
    if (live) setTimeout(watch, 300);
  });
}
async function watch() {
  history = await getConversation(activeId);
  post({ type: 'WATCH', projectId: activeId });
}

function ask(text) {
  text = text.trim();
  if (!text || live) return false;
  setLive({ text: '' });
  $('log').scrollTop = $('log').scrollHeight;
  lost = false;
  post({ type: 'ASK', projectId: activeId, text, page: isOn('attachPage'), screen: isOn('attachScreen'), mail: isOn('attachMail'), calendar: isOn('attachCalendar') });
  return true;
}
const isOn = (id) => $(id).getAttribute('aria-pressed') === 'true';
const only = (id) => ATTACH.forEach((x) => attach(x, x === id));
const attach = (id, on) => $(id).setAttribute('aria-pressed', String(on));

// ---- Projects --------------------------------------------------------------
function fillProjects() {
  $('project').replaceChildren(new Option('No project', ''), ...projects.map((p) => new Option(p.name, p.id)));
  $('project').value = project() ? activeId : '';
  $('editProject').hidden = !project();
}
async function choose(id) {
  activeId = id || null;
  await send({ type: 'SELECT_PROJECT', id: activeId });
  fillProjects();
  closeProject();
  await watch();
}
let editing = null;
let afterCreate = null;
function openProject(p, then = null) {
  editing = p?.id || null;
  afterCreate = then;
  $('pfTitle').textContent = p ? 'Project goal and notes' : 'New project';
  $('pfName').value = p?.name || '';
  $('pfGoal').value = p?.goal || '';
  $('pfNotes').value = p?.notes || '';
  $('pfError').hidden = true;
  $('savedBox').hidden = !p;
  renderSaved();
  $('projectView').hidden = false;
  $('log').hidden = true;
  document.querySelector('footer').hidden = true;
  $('projectView').scrollTop = 0;
  $('pfName').focus();
}
function closeProject() {
  editing = null;
  $('projectView').hidden = true;
  $('log').hidden = false;
  document.querySelector('footer').hidden = false;
}
function renderSaved() {
  const saved = [...(projects.find((p) => p.id === editing)?.saved || [])].reverse();
  $('savedEmpty').hidden = saved.length > 0;
  $('saved').replaceChildren(...saved.map((s) => {
    const from = el('p', 'basis', `Saved ${new Date(s.ts).toLocaleDateString()}`);
    if (/^https?:/.test(s.url)) {
      const a = Object.assign(el('a', '', s.title || s.url), { href: s.url, target: '_blank', rel: 'noopener noreferrer' });
      from.append(' from ', a);
    }
    return el('li', '', el('div', 'text', markdown(s.text)), from,
      el('div', 'acts', button('Remove', () => send({ type: 'UNKEEP', id: editing, savedId: s.id }))));
  }));
}
async function submitProject(e) {
  e.preventDefault();
  const r = await send({ type: 'SAVE_PROJECT', project: { id: editing, name: $('pfName').value, goal: $('pfGoal').value, notes: $('pfNotes').value } });
  if (!r.ok) { $('pfError').textContent = r.error; $('pfError').hidden = false; return; }
  projects = await getProjects();
  const then = afterCreate;
  afterCreate = null;
  if (!editing) {
    // Saving an answer from "No project": keep showing that chat until it is saved.
    if (then) { activeId = r.id; await then(); }
    await choose(r.id);
  } else { fillProjects(); closeProject(); render(); }
}

const openSettings = () => chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html') });

// ---- Wiring ----------------------------------------------------------------
async function applySettings() {
  const r = await send({ type: 'GET_SETTINGS_PUBLIC' });
  if (!r.ok) return;
  document.documentElement.dataset.theme = r.settings.theme;
  ready = r.providers.some(({ id, needsKey }) => r.settings.providers[id].enabled && (!needsKey || r.settings.providers[id].hasKey));
}
async function applyGoogle() {
  google = (await send({ type: 'GOOGLE_STATE' })).google || {};
  for (const [id, on] of [['attachMail', google.mail], ['attachCalendar', google.calendar]]) {
    $(id).hidden = !on;
    if (!on) attach(id, false);
  }
}
function grow() {
  $('input').style.height = 'auto';
  $('input').style.height = `${Math.min($('input').scrollHeight, 180)}px`;
}
function submit() {
  if (live) return post({ type: 'STOP', projectId: activeId });
  if (ask($('input').value)) { $('input').value = ''; grow(); }
}
function bind() {
  $('sendBtn').addEventListener('click', submit);
  $('input').addEventListener('input', grow);
  $('input').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    if (!live) submit();
  });
  for (const id of ATTACH) $(id).addEventListener('click', () => attach(id, !isOn(id)));
  $('project').addEventListener('change', (e) => choose(e.target.value));
  $('closeBtn').addEventListener('click', () => send({ type: 'CLOSE_SIDEBAR' }));
  const menu = (id, go) => $(id).addEventListener('click', () => { $('menu').hidePopover(); go(); });
  menu('editProject', () => openProject(project()));
  menu('newProject', () => openProject(null));
  menu('openSettings', openSettings);
  $('clearChat').addEventListener('click', (e) => confirmPress(e.target, 'Press again to clear', async () => {
    $('menu').hidePopover();
    const r = await send({ type: 'CLEAR_CHAT', id: activeId });
    if (!r.ok) say(r.error);
  }));
  $('projectForm').addEventListener('submit', submitProject);
  $('pfCancel').addEventListener('click', closeProject);
  $('deleteProject').addEventListener('click', (e) => confirmPress(e.target, 'Press again to delete the project and its chat', async () => {
    await send({ type: 'DELETE_PROJECT', id: editing });
    projects = await getProjects();
    await choose(null);
  }));

  // Anything changed in another tab shows up here too.
  chrome.storage.local.onChanged.addListener(async (c) => {
    if (c[convoKey(activeId)]) { history = c[convoKey(activeId)].newValue || []; if (!port && history.at(-1)?.role === 'user') await watch(); else render(); }
    if (c[KEYS.PROJECTS]) {
      projects = c[KEYS.PROJECTS].newValue || [];
      if (activeId && !project()) await choose(null);
      fillProjects();
      if (editing) renderSaved();
    }
    if (c['extent.google']) { await applyGoogle(); render(); }
    if (c[KEYS.SETTINGS]) { await applySettings(); render(); }
  });
}

/** The page's Read my screen button leaves a task for this tab. */
async function watchTasks() {
  const take = async () => {
    const { task } = await send({ type: 'TAKE_TASK' });
    if (task !== 'read-screen') return;
    attach('attachPage', false);
    attach('attachScreen', true);
    ask('Read my screen. Tell me what I am looking at and what matters on it.');
  };
  const { tabId, task } = await send({ type: 'TAKE_TASK' });
  chrome.storage.session.onChanged.addListener((c) => { if (c[`task.${tabId}`]?.newValue) take(); });
  if (task === 'read-screen') { attach('attachScreen', true); ask('Read my screen. Tell me what I am looking at and what matters on it.'); }
}

async function init() {
  const hash = new URLSearchParams(location.hash.slice(1));
  // Opened by a website instead of by Extent: stay blank.
  if (!(await send({ type: 'CHECK_KEY', key: hash.get('k') })).valid) return;
  bind();
  await Promise.all([applySettings(), applyGoogle()]);
  [projects, activeId] = await Promise.all([getProjects(), getActiveProjectId()]);
  if (!project()) activeId = null;
  fillProjects();
  document.body.hidden = false;
  await watch();
  render();
  $('log').scrollTop = history.length ? $('log').scrollHeight : 0;
  if (hash.has('focus')) $('input').focus();
  await watchTasks();
}
init();
