// content-script.js (classic script). Draws the icon dock, the selection
// toolbar and the writing card, and hosts the sidebar iframe.
// It never sees API keys: storage is locked to trusted contexts by the worker.
(() => {
  if (globalThis.__extent) return; // already running in this page
  globalThis.__extent = true;

  // After an update, copies in open tabs are cut off from the extension. The new
  // copy announces itself, and any cut-off copy cleans up after itself.
  const runtime = chrome.runtime;
  const life = new AbortController();
  const on = (target, type, fn, opts = {}) => target.addEventListener(type, fn, { ...opts, signal: life.signal });
  document.dispatchEvent(new Event('extent-started'));
  on(document, 'extent-started', () => { if (!runtime?.id) { life.abort(); host?.remove(); } });

  const isExam = () => globalThis.extentIsExamPage(location.href);
  const ask = (msg) => (async () => {
      try { return await chrome.runtime.sendMessage(msg); }
      catch { return { ok: false, error: 'Extent was updated. Reload this page.' }; }
    })();

  // ---- DOM helpers (no innerHTML, so strict page CSP / Trusted Types are fine)
  const ICONS = {
    chat: ['M4 5h16v11H9l-5 4z'],
    eye: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
    pen: ['M4 20l1-5L16 4l4 4L9 19z', 'M14 6l4 4'],
    x: ['M6 6l12 12', 'M18 6L6 18'],
  };
  function icon(name) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    for (const d of ICONS[name]) {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }
  function el(tag, props = {}, ...kids) {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  }
  function button(label, onClick, cls = '', iconName) {
    const b = el('button', { type: 'button', className: cls, title: label });
    b.setAttribute('aria-label', label);
    b.append(iconName ? icon(iconName) : label);
    b.addEventListener('mousedown', (e) => e.preventDefault()); // keep the page selection
    // isTrusted: a web page must not be able to press our buttons with script.
    b.addEventListener('click', (e) => e.isTrusted && onClick());
    return b;
  }

  const CSS = `
    :host{all:initial}
    *{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
    .root{--bg:#fff;--fg:#1c1f26;--mut:#5d6472;--line:#d9dde4;--hov:#eef0f4;--acc:#1d5fe0;--on:#fff;--err:#b42318}
    @media(prefers-color-scheme:dark){.root{--bg:#1c1f26;--fg:#eceef2;--mut:#a3aab7;--line:#3a3f4a;--hov:#2a2e38;--acc:#8db4ff;--on:#15171c;--err:#fda29b}}
    [hidden]{display:none!important}
    button{cursor:pointer;border:0;background:none;color:var(--fg);font-size:13px;border-radius:7px}
    button:hover{background:var(--hov)} button:focus-visible{outline:2px solid var(--acc);outline-offset:1px}
    svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;display:block}
    .box{position:fixed;background:var(--bg);color:var(--fg);border:1px solid var(--line);box-shadow:0 4px 18px rgba(0,0,0,.18)}
    .dock{position:fixed;right:16px;bottom:24px;display:flex;flex-direction:column;align-items:center;gap:10px}
    .dock button{width:46px;height:46px;border-radius:50%;display:grid;place-items:center;box-shadow:0 2px 8px rgba(0,0,0,.28);transition:transform .12s ease}
    .dock button:hover{transform:scale(1.08)} .dock svg{width:22px;height:22px}
    .dock button:focus-visible{outline:3px solid var(--fg);outline-offset:2px}
    .dock .yellow,.dock .yellow:hover{background:#ffcb1f;color:#2b2100}
    .dock .green,.dock .green:hover{background:#15803d;color:#fff}
    .dock .blue,.dock .blue:hover{background:#1d5fe0;color:#fff}
    .dock .min,.dock .min:hover{width:22px;height:22px;background:var(--bg);color:var(--mut);opacity:0}
    .dock:hover .min,.dock .min:focus-visible{opacity:1} .dock .min svg{width:11px;height:11px}
    @media(hover:none){.dock .min{opacity:1}}
    @media(prefers-reduced-motion:reduce){.dock button{transition:none}.dock button:hover{transform:none}}
    .bar{border-radius:10px;padding:3px;display:flex}
    .bar button{padding:7px 10px}
    .card{width:340px;max-width:calc(100vw - 24px);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:9px;font-size:14px}
    .head{display:flex;justify-content:space-between;align-items:center;font-weight:600}
    .head button{padding:5px} .head svg{width:15px;height:15px}
    textarea{width:100%;min-height:76px;resize:vertical;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);font-size:14px}
    .out{white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto;line-height:1.5}
    .out.err{color:var(--err)} .out.wait{color:var(--mut)}
    .row{display:flex;gap:6px;justify-content:flex-end}
    .row button{padding:7px 12px;border:1px solid var(--line)}
    .row .main{background:var(--acc);color:var(--on);border-color:var(--acc);font-weight:600}
    .side{position:fixed;top:0;right:0;width:min(380px,100vw);height:100vh;box-shadow:-2px 0 16px rgba(0,0,0,.18)}
    iframe{width:100%;height:100%;border:0;display:block}`;

  let host, root, dock, bar, card, side, frame;
  let prefs = { showDock: true, showSelectionBar: true };
  let lastEditable = null; // where Insert / Replace puts text

  function mount() {
    if (host?.isConnected) return;
    if (host) return void document.documentElement.appendChild(host); // page wiped us; re-attach
    host = el('div');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;top:0;left:0;width:0;height:0';
    const shadow = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    shadow.adoptedStyleSheets = [sheet];
    root = el('div', { className: 'root' });
    dock = el('div', { className: 'dock', hidden: true },
      button('Hide icons on this site', async () => { dock.hidden = true; prefs.showDock = false; await ask({ type: 'HIDE_DOCK_HERE' }); }, 'min', 'x'),
      button('Write something', openWriter, 'yellow', 'pen'),
      button('Read my screen', () => runInSidebar('read-screen'), 'green', 'eye'),
      button('Chat with Extent', () => showSidebar(true), 'blue', 'chat'));
    bar = el('div', { className: 'box bar', hidden: true });
    card = el('div', { className: 'box card', hidden: true });
    card.setAttribute('role', 'dialog');
    // Typing in our card should not trigger the page's keyboard shortcuts.
    for (const t of ['keydown', 'keypress', 'keyup']) {
      root.addEventListener(t, (e) => { if (t === 'keydown' && e.key === 'Escape') closeCard(); e.stopPropagation(); });
    }
    root.append(dock, bar, card);
    shadow.append(root);
    document.documentElement.appendChild(host);
  }

  // ---- Sidebar ------------------------------------------------------------
  function showSidebar(on) {
    if (on && isExam()) return;
    mount();
    if (on && !side) {
      frame = el('iframe', { src: chrome.runtime.getURL('src/sidebar/sidebar.html'), title: 'Extent assistant' });
      side = el('div', { className: 'side' }, frame);
      root.append(side);
    }
    if (side) side.hidden = !on;
    dock.hidden = on || !prefs.showDock || isExam();
    if (on) { bar.hidden = true; closeCard(); }
  }
  async function runInSidebar(task) {
    await ask({ type: 'QUEUE_TASK', task });
    showSidebar(true);
  }
  on(window, 'message', (e) => {
    if (frame && e.source === frame.contentWindow && e.data?.__extent === 'close') showSidebar(false);
  });

  // ---- Editable fields ----------------------------------------------------
  function editableFrom(node) {
    const n = node?.nodeType === 1 ? node : node?.parentElement;
    if (!n) return null;
    if (n.tagName === 'TEXTAREA') return n.readOnly || n.disabled ? null : n;
    if (n.tagName === 'INPUT') return /^(text|search|)$/.test(n.type) && !n.readOnly && !n.disabled ? n : null;
    if (!n.isContentEditable) return null;
    let top = n;
    while (top.parentElement?.isContentEditable) top = top.parentElement;
    return top;
  }
  function remember(target) {
    const ed = editableFrom(target);
    if (!ed) return;
    lastEditable = { el: ed };
    if ('selectionStart' in ed) {
      Object.assign(lastEditable, { start: ed.selectionStart, end: ed.selectionEnd });
    } else {
      const s = getSelection();
      if (s.rangeCount && ed.contains(s.getRangeAt(0).commonAncestorContainer)) lastEditable.range = s.getRangeAt(0).cloneRange();
    }
  }
  function putText(target, text) {
    if (!target?.el.isConnected) return false;
    const { el: ed } = target;
    ed.focus();
    if (target.start != null) ed.setSelectionRange(target.start, target.end);
    else if (target.range) { const s = getSelection(); s.removeAllRanges(); s.addRange(target.range); }
    // execCommand keeps undo working and fires the events web editors listen for.
    if (document.execCommand('insertText', false, text)) return true;
    if (target.start == null) return false;
    ed.setRangeText(text, target.start, target.end, 'end');
    ed.dispatchEvent(new InputEvent('input', { bubbles: true }));
    return true;
  }

  // ---- Selection toolbar --------------------------------------------------
  function currentSelection() {
    const a = document.activeElement;
    if (a && 'selectionStart' in a && editableFrom(a) && a.selectionEnd > a.selectionStart) {
      return { text: a.value.slice(a.selectionStart, a.selectionEnd), rect: a.getBoundingClientRect(),
        target: { el: a, start: a.selectionStart, end: a.selectionEnd } };
    }
    const s = getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) return null;
    const range = s.getRangeAt(0).cloneRange();
    const ed = editableFrom(range.commonAncestorContainer);
    return { text: s.toString(), rect: range.getBoundingClientRect(), target: ed ? { el: ed, range } : null };
  }
  function place(box, rect, w, h) {
    box.style.left = Math.max(12, Math.min(rect.left, innerWidth - w - 12)) + 'px';
    const below = rect.bottom + 8;
    box.style.top = Math.max(12, below + h < innerHeight ? below : Math.min(rect.top - h - 8, innerHeight - h - 12)) + 'px';
  }
  function updateBar() {
    if (!prefs.showSelectionBar || isExam() || (card && !card.hidden) || (side && !side.hidden)) return void (bar && (bar.hidden = true));
    const sel = currentSelection();
    if (!sel || sel.text.trim().length < 3) return void (bar && (bar.hidden = true));
    mount();
    bar.replaceChildren(
      button('Explain', () => runTool('explain', sel)),
      button('Rewrite', () => runTool('rewrite', sel)),
      button('Shorten', () => runTool('shorten', sel)),
      button('Fix', () => runTool('fix', sel)));
    bar.hidden = false;
    place(bar, sel.rect, 270, 40);
  }

  // ---- Cards --------------------------------------------------------------
  let runId = 0;
  function closeCard() { if (card) card.hidden = true; runId++; }
  function openCard(title, rect, ...body) {
    mount();
    bar.hidden = true;
    card.setAttribute('aria-label', title);
    card.replaceChildren(el('div', { className: 'head' }, title, button('Close', closeCard, '', 'x')), ...body);
    card.hidden = false;
    if (rect) { card.style.right = card.style.bottom = 'auto'; place(card, rect, 340, 250); }
    else Object.assign(card.style, { left: 'auto', top: 'auto', right: '76px', bottom: '24px' });
  }
  async function generate(req, out, row, target, putLabel) {
    const id = ++runId;
    out.className = 'out wait';
    out.textContent = 'Working…';
    row.replaceChildren();
    const r = await ask({ type: 'WRITE', ...req });
    if (id !== runId) return; // closed or superseded
    out.className = r?.ok ? 'out' : 'out err';
    out.textContent = r?.ok ? r.text : r?.error || 'Something went wrong.';
    if (!r?.ok) return void row.replaceChildren(button('Try again', () => generate(req, out, row, target, putLabel)));
    const copy = button('Copy', async () => {
      try { await navigator.clipboard.writeText(r.text); copy.textContent = 'Copied'; }
      catch { copy.textContent = 'Copy blocked here'; }
    });
    row.replaceChildren(copy);
    if (target && putLabel) {
      row.append(button(putLabel, () => {
        if (putText(target, r.text)) closeCard();
        else { out.className = 'out err'; out.textContent = `Couldn't edit that box. Copy this instead:\n\n${r.text}`; }
      }, 'main'));
    }
  }
  function runTool(action, sel) {
    const out = el('div', { className: 'out' });
    out.setAttribute('aria-live', 'polite');
    const row = el('div', { className: 'row' });
    openCard({ explain: 'Explanation', rewrite: 'Rewrite', shorten: 'Shorter', fix: 'Corrected' }[action], sel.rect, out, row);
    generate({ action, text: sel.text }, out, row, action === 'explain' ? null : sel.target, 'Replace');
  }
  function openWriter() {
    if (isExam()) return;
    remember(document.activeElement); // selectionchange can lag behind the click
    const target = lastEditable;
    const input = el('textarea', { placeholder: 'For example: a polite email asking for a two-day extension' });
    input.setAttribute('aria-label', 'What should I write?');
    const out = el('div', { className: 'out', hidden: true });
    out.setAttribute('aria-live', 'polite');
    const row = el('div', { className: 'row' });
    const go = () => {
      if (!input.value.trim()) return input.focus();
      out.hidden = false;
      generate({ action: 'write', instruction: input.value }, out, row, target, 'Insert');
    };
    openCard('What should I write?', null, input, el('div', { className: 'row' }, button('Write', go, 'main')), out, row);
    input.focus();
  }

  // ---- Reading the page (only when asked) ---------------------------------
  function extractContext() {
    const main = document.querySelector('main') || document.querySelector('article') || document.body;
    let text = (main?.innerText || '').trim();
    if (text.length < 200) text = (document.body?.innerText || '').trim();
    return {
      url: location.href, title: document.title,
      selection: (currentSelection()?.text || '').trim(),
      text: text.replace(/\n{3,}/g, '\n\n').slice(0, 20000),
    };
  }
  const nextPaint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30))));

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    switch (msg?.type) {
      case 'TOGGLE_SIDEBAR': showSidebar(!side || side.hidden); return void reply({ ok: true });
      case 'EXTRACT_CONTEXT': return void reply(extractContext());
      case 'SET_HIDDEN': // keep our own UI out of screenshots
        if (host) host.style.visibility = msg.hidden ? 'hidden' : 'visible';
        if (root) root.style.visibility = msg.hidden ? 'hidden' : '';
        nextPaint().then(() => reply({ ok: true }));
        return true;
      case 'PREFS': prefs = msg.prefs; applyPrefs(); return void reply({ ok: true });
    }
  });
  function applyPrefs() {
    if (prefs.showDock && !isExam()) mount();
    if (dock) dock.hidden = !prefs.showDock || isExam() || (side && !side.hidden);
    if (bar && !prefs.showSelectionBar) bar.hidden = true;
  }

  on(document, 'focusin', (e) => remember(e.target), true);
  on(document, 'selectionchange', () => { if (document.activeElement !== host) remember(document.activeElement); });
  on(document, 'mouseup', (e) => { if (e.target !== host) setTimeout(updateBar, 10); }, true);
  on(document, 'keyup', (e) => { if (e.shiftKey || e.key === 'Shift' || (bar && !bar.hidden)) updateBar(); }, true);
  on(document, 'scroll', () => { if (bar) bar.hidden = true; }, { capture: true, passive: true });
  on(window, 'popstate', applyPrefs);

  ask({ type: 'GET_UI_PREFS' }).then((r) => { if (r?.ok) { prefs = r.prefs; applyPrefs(); } });
})();
