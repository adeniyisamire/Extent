// content-script.js (classic script). Draws the buttons on the page,
// the selection toolbar and the writing card, and hosts the sidebar iframe.
// It never sees API keys: storage is locked to trusted contexts by the worker.
(() => {
  if (globalThis.__extentAlive?.()) return; // already running in this page
  const runtime = chrome.runtime;
  globalThis.__extentAlive = () => Boolean(runtime?.id);

  // After an update, copies in open tabs are cut off from the extension. The new
  // copy announces itself, and any cut-off copy removes itself from the page.
  const life = new AbortController();
  const on = (target, type, fn, opts = {}) => target.addEventListener(type, fn, { ...opts, signal: life.signal });
  document.dispatchEvent(new Event('extent-started'));
  on(document, 'extent-started', () => { if (!runtime?.id) { life.abort(); host?.remove(); } });

  const isExam = () => globalThis.extentIsExamPage(location.href);
  const ask = async (msg) => {
    try { return await chrome.runtime.sendMessage(msg); }
    catch { return { ok: false, error: 'Extent was updated. Reload this page.' }; }
  };

  // ---- DOM helpers (no innerHTML, so strict page CSP / Trusted Types are fine)
  const ICONS = {
    mark: ['M18 4H7v16h11', 'M7 12h8'],
    chat: ['M4 5h16v11H9l-5 4z'],
    eye: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
    pen: ['M4 20l1-5L16 4l4 4L9 19z', 'M14 6l4 4'],
    x: ['M6 6l12 12', 'M18 6L6 18'],
  };
  function icon(name) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', name);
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
    if (iconName) b.append(icon(iconName));
    if (!iconName) b.append(label);
    else if (cls.startsWith('item')) b.append(el('span', { textContent: label }));
    b.addEventListener('mousedown', (e) => e.preventDefault()); // keep the page selection
    // isTrusted: a web page must not be able to press our buttons with script.
    b.addEventListener('click', (e) => e.isTrusted && onClick());
    return b;
  }

  const CSS = `
    :host{all:initial}
    *{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
    .root{color-scheme:light dark;--bg:light-dark(#fff,#1a262e);--fg:light-dark(#17242e,#e8eff3);--mut:light-dark(#51626f,#a3b5c0);--line:light-dark(#7d8f9b,#718693);--hov:light-dark(#edf2f5,#2b3c47);--acc:light-dark(#c2185b,#ff85ae);--on:light-dark(#fff,#2b0615);--err:light-dark(#a3260f,#ffab98)}
    .root[data-theme=light]{color-scheme:light} .root[data-theme=dark]{color-scheme:dark}
    [hidden]{display:none!important}
    button{cursor:pointer;border:0;background:none;color:var(--fg);font-size:14px;line-height:1.3;border-radius:4px}
    button:hover{background:var(--hov)} button:focus-visible,textarea:focus-visible,.grip:focus-visible{outline:2px solid var(--acc);outline-offset:1px}
    svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;display:block;flex:none}
    svg.mark{stroke:var(--acc);stroke-width:3;stroke-linecap:square;stroke-linejoin:miter}
    .box{position:fixed;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:6px;box-shadow:0 6px 20px rgba(10,25,35,.2)}
    /* One small tab at the edge; the rest appears, with names, on hover or focus. */
    /* Two looks for the same four buttons, chosen in Settings. */
    .circles{position:fixed;right:16px;bottom:24px;display:flex;flex-direction:column;align-items:center;gap:10px}
    .circles .item{position:relative;width:46px;height:46px;border-radius:50%;display:grid;place-items:center;box-shadow:0 2px 8px rgba(10,25,35,.3);transition:scale .12s}
    .circles .item:hover{scale:1.08} .circles svg{width:22px;height:22px}
    .circles .item:focus-visible{outline:3px solid var(--fg);outline-offset:2px}
    .circles .write{background:#ffcb1f;color:#2b2100} .circles .look{background:#15803d;color:#fff} .circles .open{background:#1d5fe0;color:#fff}
    .circles svg.mark{stroke:currentColor}
    .circles .hide{width:22px;height:22px;background:var(--bg);color:var(--mut);opacity:0}
    .circles:hover .hide,.circles .hide:focus-visible{opacity:1} .circles .hide svg{width:11px;height:11px}
    .circles span{position:absolute;right:calc(100% + 10px);padding:5px 10px;border-radius:4px;background:var(--bg);color:var(--fg);border:1px solid var(--line);font-size:13px;white-space:nowrap;visibility:hidden;pointer-events:none}
    .circles .item:is(:hover,:focus-visible) span{visibility:visible}
    @media(hover:none){.circles .hide{opacity:1}}
    @media(prefers-reduced-motion:reduce){.circles .item{transition:none} .circles .item:hover{scale:none}}
    .dock{right:0;bottom:96px;border-right:0;border-radius:6px 0 0 6px;padding:3px;display:flex;flex-direction:column;align-items:stretch}
    .dock .item{display:flex;align-items:center;gap:9px;padding:8px;white-space:nowrap;text-align:left}
    .dock .item:not(:last-child){position:absolute;opacity:0;pointer-events:none}
    .dock:is(:hover,:focus-within) .item{position:static;opacity:1;pointer-events:auto;padding:8px 12px 8px 8px}
    .dock:not(:hover,:focus-within) .item:last-child{width:34px;overflow:hidden}
    .bar{padding:3px;display:flex}
    .bar button{padding:7px 10px}
    .card{width:360px;max-width:calc(100vw - 24px);padding:14px;display:flex;flex-direction:column;gap:10px;font-size:15px}
    .head{display:flex;justify-content:space-between;align-items:center;font-weight:650}
    .head button{padding:6px;margin:-4px}
    textarea{width:100%;min-height:84px;resize:vertical;padding:9px;border:1px solid var(--line);border-radius:4px;background:var(--bg);color:var(--fg);font-size:15px;line-height:1.45}
    .out{white-space:pre-wrap;overflow-wrap:anywhere;max-height:260px;overflow:auto;line-height:1.5}
    .out.err{color:var(--err)} .out.wait{color:var(--mut)}
    .row{display:flex;gap:6px;justify-content:flex-end} .row:empty{display:none}
    .row button{padding:7px 14px;border:1px solid var(--line)}
    .row .main{background:var(--acc);color:var(--on);border-color:var(--acc);font-weight:600}
    .side{position:fixed;top:0;right:0;width:min(var(--w,400px),100vw);height:100vh;background:var(--bg);border-left:1px solid var(--line);box-shadow:-6px 0 24px rgba(10,25,35,.16)}
    .grip{position:absolute;inset:0 auto 0 -5px;width:10px;cursor:ew-resize;touch-action:none}
    .grip:hover,.grip.on{background:linear-gradient(90deg,transparent 4px,var(--acc) 4px 6px,transparent 6px)}
    .side:has(.on) iframe{pointer-events:none}
    iframe{width:100%;height:100%;border:0;display:block}`;

  let host, root, dock, bar, card, side, frame;
  let prefs = { showDock: true, showSelectionBar: true, theme: 'system', width: 400, dockStyle: 'circles' };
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
    root.dataset.theme = prefs.theme;
    root.style.setProperty('--w', `${prefs.width}px`);
    dock = el('div', { hidden: true },
      button('Hide on this site', async () => { dock.hidden = true; prefs.showDock = false; await ask({ type: 'HIDE_DOCK_HERE' }); }, 'item hide', 'x'),
      button('Write something', openWriter, 'item write', 'pen'),
      button('Read my screen', () => runInSidebar('read-screen'), 'item look', 'eye'),
      button('Open Extent', () => showSidebar(true, true), 'item open', 'mark'));
    styleDock();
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

  function styleDock() { dock.className = prefs.dockStyle === 'tab' ? 'box dock' : 'circles'; }

  // ---- Sidebar ------------------------------------------------------------
  let opening = false;
  async function showSidebar(on, focus = false) {
    if (on && (isExam() || opening)) return;
    if (on && !side) {
      opening = true;
      const r = await ask({ type: 'OPEN_SIDEBAR' });
      opening = false;
      if (!r?.ok) return problem(r?.error);
      mount();
      frame = el('iframe', { src: `${chrome.runtime.getURL('src/sidebar/sidebar.html')}#k=${r.key}${focus ? '&focus' : ''}`, title: 'Extent', allow: 'clipboard-write' });
      side = el('div', { className: 'side' }, frame, grip());
      root.append(side);
    } else ask({ type: 'SET_OPEN', open: on });
    if (side) side.hidden = !on;
    if (on && focus) frame.focus();
    if (dock) dock.hidden = on || !prefs.showDock || isExam();
    if (on) { bar.hidden = true; closeCard(); }
  }
  async function runInSidebar(task) {
    await ask({ type: 'QUEUE_TASK', task });
    showSidebar(true, true);
  }
  function setWidth(px, save) {
    prefs.width = Math.round(Math.max(320, Math.min(px, 720, innerWidth - 40)));
    root.style.setProperty('--w', `${prefs.width}px`);
    if (save) ask({ type: 'SET_WIDTH', width: prefs.width });
  }
  /** The sidebar's left edge: drag it, or use the arrow keys. */
  function grip() {
    const g = el('div', { className: 'grip', tabIndex: 0, title: 'Drag to resize' });
    g.setAttribute('role', 'separator');
    g.setAttribute('aria-orientation', 'vertical');
    g.setAttribute('aria-label', 'Resize Extent');
    g.addEventListener('pointerdown', (e) => { if (!e.isTrusted) return; e.preventDefault(); g.setPointerCapture(e.pointerId); g.classList.add('on'); });
    g.addEventListener('pointermove', (e) => { if (g.classList.contains('on')) setWidth(innerWidth - e.clientX, false); });
    const end = () => { if (g.classList.contains('on')) { g.classList.remove('on'); setWidth(prefs.width, true); } };
    g.addEventListener('pointerup', end);
    g.addEventListener('pointercancel', end);
    g.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: 24, ArrowRight: -24 }[e.key];
      if (step) { e.preventDefault(); setWidth(prefs.width + step, true); }
    });
    return g;
  }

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
      button('Fix', () => runTool('fix', sel)),
      button('Save', () => keepSelection(sel)));
    bar.hidden = false;
    place(bar, sel.rect, bar.offsetWidth, 42);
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
    runId++;
    if (rect) { card.style.right = card.style.bottom = 'auto'; place(card, rect, 360, 250); }
    else Object.assign(card.style, { left: 'auto', top: 'auto', right: prefs.dockStyle === 'tab' ? '56px' : '76px', bottom: '24px' });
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
  function problem(text) {
    openCard('Extent', null, el('div', { className: 'out err', textContent: text || 'Something went wrong.' }));
  }
  async function keepSelection(sel) {
    const out = el('div', { className: 'out wait', textContent: 'Saving…' });
    out.setAttribute('role', 'status');
    openCard('Save to project', sel.rect, out);
    const id = runId;
    const r = await ask({ type: 'KEEP_SELECTION', text: sel.text });
    out.className = r?.ok ? 'out' : 'out err';
    out.textContent = r?.ok ? `Saved to “${r.project}” with a link to this page.` : r?.error || 'Something went wrong.';
    if (r?.ok) setTimeout(() => { if (runId === id) closeCard(); }, 2200);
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
    // The longest visible main area: Gmail and others keep several and hide the rest.
    const longest = (sel) => [...document.querySelectorAll(sel)].slice(0, 50).map((n) => (n.innerText || '').trim()).sort((x, y) => y.length - x.length)[0] || '';
    let text = longest('main, [role="main"]') || longest('article');
    if (text.length < 200) text = (document.body?.innerText || '').trim();
    return {
      url: location.href, title: document.title,
      selection: (currentSelection()?.text || '').trim(),
      text: text.replace(/\n{3,}/g, '\n\n').slice(0, 400000),
    };
  }
  const nextPaint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30))));

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    switch (msg?.type) {
      case 'TOGGLE_SIDEBAR': showSidebar(!side || side.hidden, true); return void reply({ ok: true });
      case 'HIDE_SIDEBAR': showSidebar(false); return void reply({ ok: true });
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
    if (root) { root.dataset.theme = prefs.theme; setWidth(prefs.width, false); styleDock(); }
    if (dock) dock.hidden = !prefs.showDock || isExam() || (side && !side.hidden);
    if (bar && !prefs.showSelectionBar) bar.hidden = true;
  }

  on(document, 'focusin', (e) => remember(e.target), { capture: true });
  on(document, 'selectionchange', () => { if (document.activeElement !== host) remember(document.activeElement); });
  on(document, 'mouseup', (e) => { if (e.target !== host) setTimeout(updateBar, 10); }, { capture: true });
  on(document, 'keyup', (e) => { if (e.shiftKey || e.key === 'Shift' || (bar && !bar.hidden)) updateBar(); }, { capture: true });
  on(document, 'scroll', () => { if (bar) bar.hidden = true; }, { capture: true, passive: true });
  on(window, 'popstate', applyPrefs);

  ask({ type: 'GET_UI_PREFS' }).then((r) => { if (r?.ok) { prefs = r.prefs; if (prefs.open) mount(); applyPrefs(); if (prefs.open) showSidebar(true); } });
})();
