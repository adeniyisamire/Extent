// content-script.js (classic script — no ES module imports here).
//
// Footprint is deliberately tiny: on load it only registers a message
// listener. The sidebar iframe is created lazily the first time the user
// toggles it, so ordinary pages pay almost nothing.
//
// This script reads the page DOM for context extraction but NEVER reads API
// keys or extension settings — keys live in the service worker only.

(() => {
  const HOST_ID = '__extent_host__';
  let hostEl = null;
  let iframeEl = null;
  let visible = false;

  function ensureSidebar() {
    if (hostEl) return;
    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    // Fixed floating panel, pinned right. Shadow DOM isolates our styles
    // from the page's CSS (and vice versa).
    const shadow = hostEl.attachShadow({ mode: 'open' });
    const wrap = document.createElement('div');
    wrap.style.cssText = [
      'position:fixed',
      'top:0',
      'right:0',
      'width:380px',
      'height:100vh',
      'z-index:2147483647',
      'box-shadow:-2px 0 16px rgba(0,0,0,.18)',
      'transform:translateX(100%)',
      'transition:transform .18s ease',
      'background:transparent',
    ].join(';');

    iframeEl = document.createElement('iframe');
    iframeEl.src = chrome.runtime.getURL('src/sidebar/sidebar.html');
    iframeEl.setAttribute('title', 'Extent assistant');
    iframeEl.style.cssText =
      'width:100%;height:100%;border:0;border-radius:0;background:transparent;';

    wrap.appendChild(iframeEl);
    shadow.appendChild(wrap);
    document.documentElement.appendChild(hostEl);
    hostEl.__wrap = wrap;
  }

  function show() {
    ensureSidebar();
    requestAnimationFrame(() => {
      hostEl.__wrap.style.transform = 'translateX(0)';
    });
    visible = true;
  }

  function hide() {
    if (hostEl) hostEl.__wrap.style.transform = 'translateX(100%)';
    visible = false;
  }

  function toggle() {
    visible ? hide() : show();
  }

  // --- Page context extraction ------------------------------------------
  function extractContext() {
    const selection = String(window.getSelection?.() || '').trim();
    // Heuristic main-content grab: prefer <main>/<article>, else body text.
    const main =
      document.querySelector('main') ||
      document.querySelector('article') ||
      document.body;
    let text = '';
    if (main) {
      // innerText respects visibility/line breaks better than textContent.
      text = (main.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
    }
    return {
      url: location.href,
      title: document.title,
      selection,
      text: text.slice(0, 20000),
    };
  }

  // --- Message routing ---------------------------------------------------
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    switch (msg?.type) {
      case 'TOGGLE_SIDEBAR':
        toggle();
        sendResponse({ ok: true, visible });
        return true;
      case 'SHOW_SIDEBAR':
        show();
        sendResponse({ ok: true });
        return true;
      case 'HIDE_SIDEBAR':
        hide();
        sendResponse({ ok: true });
        return true;
      case 'EXTRACT_CONTEXT':
        sendResponse(extractContext());
        return true;
      default:
        return false;
    }
  });

  // Let the sidebar iframe ask us (its parent) to close, via postMessage.
  window.addEventListener('message', (e) => {
    if (e.data?.__extent === 'close') hide();
  });
})();
