// service-worker.js (ES module). The only context that calls AI providers and
// the only one that changes projects and conversations.
import '../common/exam-guard.js';
import { getSettings, redactSettings, KEYS, db, convoKey, getProjects, getConversation, getActiveProjectId, setActiveProjectId } from '../common/storage.js';
import { runChat, listProviders } from '../lib/providers/registry.js';
import { buildMessages } from '../lib/memory/context-builder.js';
import { lookupMessages, readLookup, needsAi } from '../lib/memory/lookup.js';
import { googleState, setClientId, connect, disconnect, findMail, findEvents } from '../lib/google.js';
import { buildWriteMessages } from '../lib/writing.js';

const CONTENT_FILES = ['src/common/exam-guard.js', 'src/content/content-script.js'];
const HIDDEN = 'extent.dockHiddenHosts';
const WIDTH = 'extent.sidebarWidth';
const EXAM_MSG = 'Extent is switched off on exam and quiz pages.';

// Content scripts can normally read extension storage. Lock it so that only the
// worker and Extent's own pages can reach keys, projects and conversations.
const locked = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

// Per-tab state (sidebar open, its one-time key, a queued task). Survives the
// worker being put to sleep; gone when the browser closes.
const tabGet = async (kind, id) => (await chrome.storage.session.get(`${kind}.${id}`))[`${kind}.${id}`];
const tabSet = (kind, id, value) => chrome.storage.session.set({ [`${kind}.${id}`]: value });
chrome.tabs.onRemoved.addListener((id) => chrome.storage.session.remove(['open', 'key', 'task'].map((k) => `${k}.${id}`)));

chrome.action.onClicked.addListener((tab) => toggleSidebar(tab));
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'toggle-sidebar') return;
  toggleSidebar(tab || (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]);
});

async function toTab(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg, { frameId: 0 });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
    return chrome.tabs.sendMessage(tabId, msg, { frameId: 0 });
  }
}
/** True for exam pages, including quizzes embedded in a frame. */
async function isExam(tab) {
  if (extentIsExamPage(tab?.url || '')) return true;
  if (!tab?.id) return false;
  try {
    const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => location.href, injectImmediately: true });
    return frames.some((f) => extentIsExamPage(f.result || ''));
  } catch { return false; }
}
async function badge(tabId, title) {
  await chrome.action.setBadgeText({ tabId, text: 'off' });
  await chrome.action.setTitle({ tabId, title });
}
async function toggleSidebar(tab) {
  if (!tab?.id) return;
  if (await isExam(tab)) return badge(tab.id, EXAM_MSG);
  try { await toTab(tab.id, { type: 'TOGGLE_SIDEBAR' }); }
  catch { await badge(tab.id, "Your browser doesn't allow extensions on this page."); }
}

async function uiPrefs(tab) {
  const s = await getSettings();
  const local = await chrome.storage.local.get([HIDDEN, WIDTH]);
  let host = '';
  try { host = new URL(tab.url).hostname; } catch { /* no host */ }
  return {
    showDock: s.showDock && !(local[HIDDEN] || []).includes(host),
    dockStyle: s.dockStyle, showSelectionBar: s.showSelectionBar,
    theme: s.theme, width: local[WIDTH] || 400,
    open: Boolean(await tabGet('open', tab.id)),
  };
}

async function capture(tab) {
  if (!(await chrome.tabs.get(tab.id)).active) throw new Error('Go back to this tab, then try again.');
  await toTab(tab.id, { type: 'SET_HIDDEN', hidden: true });
  try {
    return await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 });
  } finally {
    await toTab(tab.id, { type: 'SET_HIDDEN', hidden: false }).catch(() => {});
  }
}

// ---- Asking ----------------------------------------------------------------
// The worker owns each answer: it is written to storage when it finishes even
// if the user has moved to another page, and any sidebar showing that
// conversation can follow it live.
const runs = new Map(); // conversation key -> { stop, text, status }
const watchers = new Map(); // port -> conversation key
const tell = (key, event) => { for (const [port, k] of watchers) if (k === key) { try { port.postMessage(event); } catch { /* closed */ } } };

/** Finds the emails and events that a question is about. */
async function lookUp({ mail, calendar }, question, history, status, signal) {
  const on = await googleState();
  if ((mail && !on.mail) || (calendar && !on.calendar)) throw new Error('That Google account is no longer connected. Connect it in Settings.');
  let reply = '';
  if (needsAi({ question, mail, calendar })) {
    status('Working out what to look for');
    const r = await runChat({ settings: await getSettings(), messages: lookupMessages({ question, history, mail, calendar }), signal });
    if (r.stopped) return {};
    reply = r.text;
  }
  const plan = readLookup(reply, { question, history });
  const found = {};
  if (mail) {
    for (const query of plan.searches) { // from the closest search to the loosest
      status(`Searching Gmail for: ${query}`);
      found.mail = { query, items: await findMail(query) };
      if (found.mail.items.length || signal.aborted) break;
    }
  }
  if (calendar) {
    status('Reading your calendar');
    found.calendar = { from: plan.from, to: plan.to, items: await findEvents(plan.from, plan.to) };
  }
  return found;
}

async function ask({ projectId, text, page: wantPage, screen: wantScreen, mail: wantMail, calendar: wantCalendar, retry }, tab) {
  const key = convoKey(projectId);
  if (runs.has(key)) throw new Error('Extent is still answering in this chat. Stop it first.');
  const run = { stop: new AbortController(), text: '', status: '' };
  runs.set(key, run);
  const status = (s) => { run.status = s; tell(key, { type: 'status', status: s }); };
  const awake = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000); // Chrome stops idle workers after 30 seconds
  try {
    if (await isExam(tab)) throw new Error(EXAM_MSG);
    if (retry) {
      const last = (await db.dropErrors(projectId)).at(-1);
      if (last?.role !== 'user') return;
      ({ page: wantPage, screen: wantScreen, mail: wantMail, calendar: wantCalendar } = last);
    } else {
      await db.append(projectId, { role: 'user', content: text, page: Boolean(wantPage), screen: Boolean(wantScreen), mail: Boolean(wantMail), calendar: Boolean(wantCalendar) });
    }
    const basis = []; // what the answer rests on, shown beside it
    let page = null, image = null;
    if (wantPage) {
      status('Reading the page');
      page = await toTab(tab.id, { type: 'EXTRACT_CONTEXT' }).catch(() => null);
      if (!page?.text && !page?.selection) throw new Error("Extent can't read any text on this page. Try Screen instead, or turn off Page.");
    }
    if (wantScreen) {
      status('Looking at the screen');
      image = await capture(tab);
    }
    const history = await getConversation(projectId);
    const { mail, calendar } = wantMail || wantCalendar
      ? await lookUp({ mail: wantMail, calendar: wantCalendar }, history.findLast((m) => m.role === 'user').content, history, status, run.stop.signal) : {};
    const project = (await getProjects()).find((p) => p.id === projectId) || null;
    const { messages, partial } = buildMessages({ project, page, image, mail, calendar, history });
    if (page) basis.push({ kind: 'page', title: page.title || page.url, url: page.url, partial, selection: Boolean(page.selection) });
    if (image) basis.push({ kind: 'screen' });
    const links = (items) => items.map((x) => ({ title: x.title, url: x.url }));
    if (mail) basis.push({ kind: 'mail', title: mail.query, items: links(mail.items) });
    if (calendar) basis.push({ kind: 'calendar', from: calendar.from.getTime(), to: calendar.to.getTime() - 1, items: links(calendar.items) });
    if (project && (project.goal || project.notes || project.saved?.length)) basis.push({ kind: 'project', title: project.name, saved: project.saved?.length || 0 });
    status('Thinking');
    const r = await runChat({
      settings: await getSettings(), messages, signal: run.stop.signal,
      onText: (t) => { run.text += t; run.status = ''; tell(key, { type: 'text', text: t }); },
    });
    if (r.text.trim()) {
      await db.append(projectId, { role: 'assistant', content: r.text, provider: r.provider, model: r.model, fellBack: r.fellBack, cut: r.cut, stopped: r.stopped, interrupted: r.interrupted, basis });
    } else {
      await db.append(projectId, { role: 'error', content: 'Stopped before an answer arrived.' });
    }
  } catch (e) {
    await db.append(projectId, { role: 'error', content: e?.message || String(e) });
  } finally {
    clearInterval(awake);
    runs.delete(key);
    tell(key, { type: 'done' });
  }
}

const isOwnPage = (sender) => Boolean(sender.url?.startsWith(chrome.runtime.getURL('')));

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'chat' || !isOwnPage(port.sender)) return port.disconnect();
  port.onDisconnect.addListener(() => watchers.delete(port));
  port.onMessage.addListener(async (m) => {
    await locked;
    const key = convoKey(m.projectId);
    if (m.type === 'WATCH') {
      watchers.set(port, key);
      const run = runs.get(key);
      port.postMessage({ type: 'state', run: run ? { text: run.text, status: run.status } : null });
    }
    if (m.type === 'STOP') runs.get(key)?.stop.abort();
    if (m.type === 'ASK') watchers.set(port, key);
    if (m.type === 'ASK') ask(m, port.sender.tab).catch((e) => port.postMessage({ type: 'refused', error: e.message, text: m.text }));
  });
});

// ---- Messages --------------------------------------------------------------
// Callable from any page's content script.
const PUBLIC = {
  GET_UI_PREFS: async (_m, tab) => ({ prefs: await uiPrefs(tab) }),
  HIDE_DOCK_HERE: async (_m, tab) => {
    const cur = (await chrome.storage.local.get(HIDDEN))[HIDDEN] || [];
    await chrome.storage.local.set({ [HIDDEN]: [...new Set([...cur, new URL(tab.url).hostname])] });
  },
  // The sidebar page only works with a key made here, so that a website can't
  // put its own copy of the sidebar in a frame and trick someone into using it.
  OPEN_SIDEBAR: async (_m, tab) => {
    const key = crypto.randomUUID();
    await tabSet('key', tab.id, key);
    await tabSet('open', tab.id, true);
    return { key };
  },
  SET_OPEN: async (m, tab) => tabSet('open', tab.id, Boolean(m.open)),
  SET_WIDTH: async (m) => chrome.storage.local.set({ [WIDTH]: Math.max(320, Math.min(720, Number(m.width) || 400)) }),
  QUEUE_TASK: async (m, tab) => {
    if (m.task !== 'read-screen') throw new Error('Unknown task.');
    await tabSet('task', tab.id, m.task);
  },
  WRITE: async (m) => {
    const awake = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);
    try { return await runChat({ settings: await getSettings(), messages: buildWriteMessages(m) }); }
    finally { clearInterval(awake); }
  },
  KEEP_SELECTION: async (m, tab) => {
    const id = await getActiveProjectId();
    const project = (await getProjects()).find((p) => p.id === id);
    if (!project) throw new Error('Open Extent and choose a project first. Saved text belongs to a project.');
    await db.keep(id, { text: m.text, url: tab.url, title: tab.title || '' });
    return { project: project.name };
  },
};
// Callable only from Extent's own pages (sidebar, settings).
const PRIVATE = {
  CHECK_KEY: async (m, tab) => ({ valid: Boolean(tab && m.key) && (await tabGet('key', tab.id)) === m.key }),
  CLOSE_SIDEBAR: async (_m, tab) => { await toTab(tab.id, { type: 'HIDE_SIDEBAR' }); },
  GET_SETTINGS_PUBLIC: async () => ({ settings: redactSettings(await getSettings()), providers: listProviders() }),
  TAKE_TASK: async (_m, tab) => {
    const task = tab && (await tabGet('task', tab.id));
    if (task) await chrome.storage.session.remove(`task.${tab.id}`);
    return { task: task || null, tabId: tab?.id ?? null };
  },
  SAVE_PROJECT: async (m) => ({ id: await db.saveProject(m.project) }),
  DELETE_PROJECT: async (m) => { runs.get(convoKey(m.id))?.stop.abort(); await db.deleteProject(m.id); },
  SELECT_PROJECT: async (m) => setActiveProjectId(m.id),
  KEEP: async (m) => { await db.keep(m.id, m.item); },
  UNKEEP: async (m) => { await db.unkeep(m.id, m.savedId); },
  CLEAR_CHAT: async (m) => {
    if (runs.has(convoKey(m.id))) throw new Error('Stop the answer first.');
    await db.clear(m.id);
  },
  GOOGLE_STATE: async () => ({ google: await googleState(), redirect: chrome.identity.getRedirectURL() }),
  GOOGLE_CLIENT: async (m) => setClientId(m.clientId),
  GOOGLE_CONNECT: async (m) => connect(m.service),
  GOOGLE_DISCONNECT: async (m) => disconnect(m.service),
  RESTORE: async (m) => db.restore(m.backup),
};
const EXAM_EXEMPT = new Set(['GET_UI_PREFS', 'GET_SETTINGS_PUBLIC', 'SET_OPEN', 'GOOGLE_STATE', 'CHECK_KEY', 'TAKE_TASK', 'CLOSE_SIDEBAR']);
const EXAM_DEEP = new Set(['OPEN_SIDEBAR', 'WRITE']); // worth the extra check of every frame

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    await locked;
    const type = msg?.type;
    const fn = (Object.hasOwn(PUBLIC, type) && PUBLIC[type]) || (isOwnPage(sender) && Object.hasOwn(PRIVATE, type) && PRIVATE[type]);
    if (!fn) throw new Error('Unknown message type.');
    if (!EXAM_EXEMPT.has(type) && (EXAM_DEEP.has(type) ? await isExam(sender.tab) : extentIsExamPage(sender.tab?.url || ''))) throw new Error(EXAM_MSG);
    return fn(msg, sender.tab);
  })().then((r) => reply({ ok: true, ...r }), (e) => reply({ ok: false, error: e?.message || String(e) }));
  return true;
});

// Apply display settings to open tabs straight away.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local' || !(changes[KEYS.SETTINGS] || changes[HIDDEN] || changes[WIDTH])) return;
  for (const t of await chrome.tabs.query({})) {
    chrome.tabs.sendMessage(t.id, { type: 'PREFS', prefs: await uiPrefs(t) }, { frameId: 0 }).catch(() => {});
  }
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  // Show up in tabs that were already open, so nobody has to refresh them.
  for (const t of await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] })) {
    if (!t.discarded) chrome.scripting.executeScript({ target: { tabId: t.id }, files: CONTENT_FILES }).catch(() => {});
  }
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
