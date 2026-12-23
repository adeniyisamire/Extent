// service-worker.js (ES module). The ONLY context that reads API keys and
// talks to AI providers. The sidebar and content script never see keys.

import { getSettings, redactSettings } from '../common/storage.js';
import { runChat, listProviders } from '../lib/providers/registry.js';
import { buildSystemMessage } from '../lib/memory/context-builder.js';

const CONTENT_SCRIPT = 'src/content/content-script.js';

// ---------------------------------------------------------------------------
// Toolbar click + keyboard command both toggle the sidebar on the active tab.
// ---------------------------------------------------------------------------
chrome.action.onClicked.addListener((tab) => {
  if (tab?.id) toggleSidebar(tab.id);
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-sidebar') return;
  const tab = await activeTab();
  if (tab?.id) toggleSidebar(tab.id);
});

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

// Try to message the content script; if it isn't there (page predates install,
// or was reloaded), inject it then retry once. Fails gracefully on pages where
// injection is forbidden (chrome://, the Web Store, PDF viewer, etc.) — which
// is exactly the "respect protected environments" behavior we want.
async function toggleSidebar(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'TOGGLE_SIDEBAR' });
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [CONTENT_SCRIPT],
      });
      await chrome.tabs.sendMessage(tabId, { type: 'SHOW_SIDEBAR' });
    } catch (err) {
      console.warn('Extent: cannot open here —', err?.message || err);
    }
  }
}

// ---------------------------------------------------------------------------
// Message API for the sidebar.
// ---------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      switch (msg?.type) {
        case 'GET_SETTINGS_PUBLIC': {
          const s = await getSettings();
          sendResponse({ ok: true, settings: redactSettings(s), providers: listProviders() });
          break;
        }
        case 'GET_PAGE_CONTEXT': {
          const tab = await activeTab();
          if (!tab?.id) return sendResponse({ ok: false, error: 'No active tab.' });
          try {
            const ctx = await chrome.tabs.sendMessage(tab.id, { type: 'EXTRACT_CONTEXT' });
            sendResponse({ ok: true, context: ctx });
          } catch {
            // Inject then retry (page may not have the content script yet).
            try {
              await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                files: [CONTENT_SCRIPT],
              });
              const ctx = await chrome.tabs.sendMessage(tab.id, { type: 'EXTRACT_CONTEXT' });
              sendResponse({ ok: true, context: ctx });
            } catch {
              sendResponse({ ok: false, error: 'This page does not allow context access.' });
            }
          }
          break;
        }
        case 'CHAT': {
          const settings = await getSettings();
          const system = buildSystemMessage({
            project: msg.project || null,
            pageContext: msg.pageContext || null,
          });
          const messages = [system, ...(msg.messages || [])];
          const result = await runChat({ settings, messages });
          sendResponse({ ok: true, ...result });
          break;
        }
        default:
          sendResponse({ ok: false, error: 'Unknown message type.' });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();
  return true; // keep the channel open for the async response
});

// First-run: open options so the user can configure a provider.
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html') });
  }
});
