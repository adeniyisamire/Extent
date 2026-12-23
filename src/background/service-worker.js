// service-worker.js (ES module). The only context that calls AI providers.
import '../common/exam-guard.js';
import { getSettings, redactSettings, KEYS } from '../common/storage.js';
import { runChat, listProviders } from '../lib/providers/registry.js';
import { buildSystemMessage } from '../lib/memory/context-builder.js';
import { buildWriteMessages } from '../lib/writing.js';

const CONTENT_FILES = ['src/common/exam-guard.js', 'src/content/content-script.js'];
const HIDDEN = 'extent.dockHiddenHosts';
const EXAM_MSG = 'Extent is switched off on exam and quiz pages.';

// Content scripts can normally read extension storage. Lock it so that only the
// worker and Extent's own pages can reach keys, projects and conversations.
const locked = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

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
async function badge(tabId, title) {
  await chrome.action.setBadgeText({ tabId, text: 'off' });
  await chrome.action.setTitle({ tabId, title });
}
async function toggleSidebar(tab) {
  if (!tab?.id) return;
  if (extentIsExamPage(tab.url || '')) return badge(tab.id, EXAM_MSG);
  try { await toTab(tab.id, { type: 'TOGGLE_SIDEBAR' }); }
  catch { await badge(tab.id, 'Your browser does not allow extensions on this page.'); }
}

async function uiPrefs(url) {
  const s = await getSettings();
  const hidden = (await chrome.storage.local.get(HIDDEN))[HIDDEN] || [];
  let host = '';
  try { host = new URL(url).hostname; } catch { /* no host */ }
  return { showDock: s.showDock && !hidden.includes(host), showSelectionBar: s.showSelectionBar };
}

async function capture(tab) {
  if (!(await chrome.tabs.get(tab.id)).active) throw new Error('Switch back to this tab first.');
  await toTab(tab.id, { type: 'SET_HIDDEN', hidden: true });
  try {
    return await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 });
  } finally {
    await toTab(tab.id, { type: 'SET_HIDDEN', hidden: false }).catch(() => {});
  }
}

const taskKey = (tabId) => `task.${tabId}`;

// Callable from any page's content script.
const PUBLIC = {
  GET_UI_PREFS: async (_m, tab) => ({ prefs: await uiPrefs(tab.url) }),
  HIDE_DOCK_HERE: async (_m, tab) => {
    const cur = (await chrome.storage.local.get(HIDDEN))[HIDDEN] || [];
    await chrome.storage.local.set({ [HIDDEN]: [...new Set([...cur, new URL(tab.url).hostname])] });
  },
  QUEUE_TASK: async (m, tab) => {
    if (m.task !== 'read-screen') throw new Error('Unknown task.');
    await chrome.storage.session.set({ [taskKey(tab.id)]: m.task });
  },
  WRITE: async (m) => stayAwake(runChat({ settings: await getSettings(), messages: buildWriteMessages(m) })),
};
// Callable only from Extent's own pages (sidebar, settings).
const PRIVATE = {
  GET_SETTINGS_PUBLIC: async () => ({ settings: redactSettings(await getSettings()), providers: listProviders() }),
  GET_TAB_ID: async (_m, tab) => ({ tabId: tab?.id ?? null }),
  GET_PAGE_CONTEXT: async (_m, tab) => ({ context: await toTab(tab.id, { type: 'EXTRACT_CONTEXT' }) }),
  CAPTURE_SCREEN: async (_m, tab) => ({ image: await capture(tab) }),
};
const EXAM_EXEMPT = new Set(['GET_UI_PREFS', 'GET_SETTINGS_PUBLIC', 'GET_TAB_ID']);

// Chrome stops an idle worker after 30 seconds; slow local models need longer.
async function stayAwake(promise) {
  const t = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  try { return await promise; } finally { clearInterval(t); }
}

// Sidebar chat: tokens stream back over a port. Closing the port stops the answer.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'chat' || !port.sender.url?.startsWith(chrome.runtime.getURL(''))) return port.disconnect();
  const abort = new AbortController();
  let open = true;
  port.onDisconnect.addListener(() => { open = false; abort.abort(); });
  const post = (m) => open && port.postMessage(m);
  port.onMessage.addListener(async (m) => {
    try {
      if (extentIsExamPage((await chrome.tabs.get(port.sender.tab.id)).url || '')) throw new Error(EXAM_MSG);
      const messages = [buildSystemMessage({ project: m.project, pageContext: m.pageContext }), ...m.messages];
      if (m.image) messages[messages.length - 1] = { ...messages.at(-1), image: m.image };
      const r = await stayAwake(runChat({
        settings: await getSettings(), messages, signal: abort.signal, onToken: (token) => post({ token }),
      }));
      post({ done: true, ...r });
    } catch (e) {
      post({ error: e?.message || String(e) });
    }
  });
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    await locked;
    const own = sender.url?.startsWith(chrome.runtime.getURL(''));
    const type = msg?.type;
    const fn = (Object.hasOwn(PUBLIC, type) && PUBLIC[type]) || (own && Object.hasOwn(PRIVATE, type) && PRIVATE[type]);
    if (!fn) throw new Error('Unknown message type.');
    if (!EXAM_EXEMPT.has(type) && extentIsExamPage(sender.tab?.url || '')) throw new Error(EXAM_MSG);
    return fn(msg, sender.tab);
  })().then((r) => reply({ ok: true, ...r }), (e) => reply({ ok: false, error: e?.message || String(e) }));
  return true;
});

// Apply icon settings to open tabs straight away.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local' || !(changes[KEYS.SETTINGS] || changes[HIDDEN])) return;
  for (const t of await chrome.tabs.query({})) {
    chrome.tabs.sendMessage(t.id, { type: 'PREFS', prefs: await uiPrefs(t.url) }, { frameId: 0 }).catch(() => {});
  }
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
  // Show up in tabs that were already open, so nobody has to refresh them.
  for (const t of await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] })) {
    if (!t.discarded) chrome.scripting.executeScript({ target: { tabId: t.id }, files: CONTENT_FILES }).catch(() => {});
  }
});
