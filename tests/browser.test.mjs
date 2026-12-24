// Loads the real extension in Chromium against a pretend AI and pretend sites.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const DIR = fileURLToPath(new URL('..', import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(40)) { const v = await fn(); if (v) return v; }
  assert.fail(`Timed out waiting for: ${what}`);
}
const serve = (handler) => new Promise((done) => {
  const s = http.createServer(handler).listen(0, '127.0.0.1', () => done({ url: `http://127.0.0.1:${s.address().port}`, stop: () => { s.closeAllConnections(); s.close(); } }));
});

let ai, site, ctx, sw, id;
const asked = []; // what the pretend AI received
let release; // lets a held answer finish

before(async () => {
  ai = await serve((q, s) => {
    let b = '';
    q.on('data', (d) => (b += d)).on('end', async () => {
      const m = JSON.parse(b).messages;
      asked.push(m);
      const text = m.at(-1).content;
      const put = (t) => s.write(`${JSON.stringify({ message: { content: t } })}\n`);
      if (text.includes('FAIL')) { s.statusCode = 400; return s.end('{"error":"broken on purpose"}'); }
      if (text.includes('EVIL')) put('<img src=x onerror="document.title=\'hacked\'"> ![x](https://evil.test/?q=secret) [ok](javascript:alert(1)) [site](https://good.test)');
      else if (text.includes('HOLD')) { put('First half, '); await new Promise((r) => { release = r; q.socket.on('close', r); }); put('second half.'); }
      else if (text.includes('<text>')) put('We are asking residents.');
      else put(`Echo: ${text.split('\n').at(-1)}`);
      s.end('{"done":true}\n');
    });
  });
  site = await serve((q, s) => {
    s.setHeader('content-type', 'text/html');
    if (q.url.startsWith('/attack')) return s.end(`<body>free prizes<iframe id=f width=400 height=600 src="chrome-extension://${id}/src/sidebar/sidebar.html"></iframe>`);
    if (q.url.startsWith('/embeds-exam')) return s.end('<body>Course page<iframe src="/mod/quiz/attempt.php"></iframe>');
    if (q.url.includes('/mod/quiz')) return s.end('<body>Question 1');
    s.end(`<title>River ${q.url}</title><body style="margin:40px;background:#fff"><p id=p>The gauge read 4.2 metres on Tuesday.</p><textarea id=t rows=3 cols=40>We is asking residents.</textarea>`);
  });
  ctx = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true, viewport: { width: 1200, height: 800 }, args: [`--disable-extensions-except=${DIR}`, `--load-extension=${DIR}`] });
  sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  id = new URL(sw.url()).host;
  // The shape that v0.2 stored, to prove that existing data still works.
  await sw.evaluate(async (endpoint) => chrome.storage.local.set({
    'extent.settings': { theme: 'light', activeProvider: 'ollama', fallbackOrder: ['ollama'], providers: { ollama: { enabled: true, endpoint }, openai: { enabled: false, apiKey: 'sk-secret' } } },
    'extent.projects': [{ id: 'p_old', name: 'Old project', goal: 'Old goal', notes: '', archived: false, createdAt: 1, updatedAt: 1 }],
    'extent.activeProjectId': 'p_old',
    'extent.convo.p_old': [{ role: 'user', content: 'old question', ts: 1 }, { role: 'assistant', content: 'old answer', ts: 2 }],
  }), ai.url);
});
after(async () => { release?.(); await ctx?.close(); ai?.stop(); site?.stop(); });

const stored = (key) => sw.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
const sidebar = (p) => p.frames().find((f) => f.url().includes('sidebar.html'));
async function visit(path) { const p = await ctx.newPage(); await p.goto(site.url + path); await p.bringToFront(); return p; }
async function toggle(p) {
  await p.bringToFront();
  await sw.evaluate(async (url) => { const [t] = await chrome.tabs.query({ url: `${url}*` }); await chrome.tabs.sendMessage(t.id, { type: 'TOGGLE_SIDEBAR' }); }, p.url());
}
async function open(path) {
  const p = await visit(path);
  await toggle(p);
  const f = await until(() => sidebar(p), 'the sidebar');
  await f.waitForSelector('#input', { state: 'visible' });
  return { p, f };
}
const ask = async (f, text) => { await f.fill('#input', text); await f.press('#input', 'Enter'); };
const answered = (f, text) => f.waitForSelector(`.answer:not(.live):has-text("${text}")`);

test('data from v0.2 is still there', async () => {
  const { p, f } = await open('/upgrade');
  await answered(f, 'old answer');
  assert.equal(await f.inputValue('#project'), 'p_old');
  await p.close();
});
test('two tabs in one chat keep every message, and stay in step', async () => {
  const a = await open('/a'), b = await open('/b');
  await ask(a.f, 'from A'); await answered(a.f, 'Echo: from A');
  await ask(b.f, 'from B'); await answered(b.f, 'Echo: from B');
  assert.deepEqual((await stored('extent.convo.p_old')).map((m) => m.content), ['old question', 'old answer', 'from A', 'Echo: from A', 'from B', 'Echo: from B']);
  await answered(a.f, 'Echo: from B');
  await a.p.close(); await b.p.close();
});
test('Page sends the page with the question, and the answer says so', async () => {
  const { p, f } = await open('/basis');
  await ask(f, 'no page'); await answered(f, 'Echo: no page');
  assert.ok(!asked.at(-1).at(-1).content.includes('4.2 metres'));
  await f.click('#attachPage');
  await ask(f, 'use page'); await answered(f, 'Echo: use page');
  assert.ok(asked.at(-1).at(-1).content.includes('4.2 metres'));
  assert.match(await f.locator('.answer').last().locator('.basis').textContent(), /River \/basis/);
  await p.close();
});
test('Screen sends a picture', async () => {
  const { p, f } = await open('/screen');
  await f.click('#attachScreen');
  await ask(f, 'look'); await answered(f, 'Echo: look');
  assert.ok(asked.at(-1).at(-1).images[0].length > 1_000);
  await p.close();
});
test('an answer survives moving to another page, and the sidebar stays open', async () => {
  const { p, f } = await open('/first');
  await ask(f, 'HOLD on');
  await f.waitForSelector('.answer.live:has-text("First half")');
  await p.goto(`${site.url}/second`);
  const g = await until(() => sidebar(p), 'the sidebar to reopen');
  await g.waitForSelector('.answer.live:has-text("First half")');
  release();
  await answered(g, 'First half, second half.');
  await g.click('#closeBtn');
  await p.goto(`${site.url}/third`); await wait(500);
  assert.equal(sidebar(p), undefined);
  await p.close();
});
test('Stop keeps what has arrived', async () => {
  const { p, f } = await open('/stop');
  await ask(f, 'HOLD again');
  await f.waitForSelector('.answer.live:has-text("First half")');
  await f.click('#sendBtn');
  await f.waitForSelector('.basis:has-text("You stopped it here")');
  assert.equal(await f.textContent('#sendBtn'), 'Ask');
  await p.close();
});
test('if Chrome stops the worker mid-answer, the sidebar says so and can try again', async () => {
  const { p, f } = await open('/killed');
  await ask(f, 'HOLD this');
  await f.waitForSelector('.answer.live:has-text("First half")');
  const o = await ctx.newPage();
  await o.goto(`chrome-extension://${id}/src/options/options.html`);
  const own = await ctx.newCDPSession(o);
  await own.send('ServiceWorker.enable');
  await sw.evaluate(() => { globalThis.sameWorker = true; });
  await own.send('ServiceWorker.stopAllWorkers');
  await o.close(); await p.bringToFront();
  await f.waitForSelector('.trouble:has-text("interrupted")');
  sw = ctx.serviceWorkers().at(-1);
  assert.equal(await sw.evaluate(() => globalThis.sameWorker), undefined, 'the worker really was replaced');
  const held = asked.length;
  await f.click('.trouble button:has-text("Try again")');
  await until(() => asked.length > held, 'the second try');
  await f.waitForSelector('.answer.live:has-text("First half")');
  release();
  await answered(f, 'First half, second half.');
  await p.close();
});
test('a failure can be tried again without repeating the question', async () => {
  const { p, f } = await open('/fail');
  const n = (await stored('extent.convo.p_old')).length;
  await ask(f, 'FAIL please');
  await f.waitForSelector('.trouble:has-text("broken on purpose")');
  await f.click('.trouble button:has-text("Try again")');
  await until(async () => asked.filter((m) => m.at(-1).content.endsWith('FAIL please')).length === 2, 'the second try');
  await f.waitForSelector('.trouble');
  assert.equal((await stored('extent.convo.p_old')).length, n + 2);
  await p.close();
});
test('an answer cannot inject code, load images or make unsafe links', async () => {
  const { p, f } = await open('/evil');
  const loads = []; ctx.on('request', (r) => r.url().includes('evil.test') && loads.push(r.url()));
  await ask(f, 'EVIL'); await answered(f, 'onerror');
  const last = f.locator('.answer').last();
  assert.equal(await last.locator('img').count(), 0);
  assert.deepEqual(await last.locator('a').evaluateAll((as) => as.map((a) => a.protocol)), ['https:', 'https:']);
  assert.deepEqual(loads, []);
  await p.close();
});
test('saving an answer adds it to the project, and later questions use it', async () => {
  const { p, f } = await open('/save');
  await f.click('#menuBtn'); await f.click('#newProject');
  await f.fill('#pfName', 'Flood'); await f.fill('#pfGoal', 'Brief the council'); await f.click('#projectForm .main');
  await f.waitForSelector('.start:has-text("Brief the council")');
  await f.click('#attachPage');
  await ask(f, 'remember this'); await answered(f, 'Echo: remember this');
  await f.click('.acts button:has-text("Save")');
  await f.waitForSelector('.acts button:has-text("Saved to project")');
  await f.click('#attachPage');
  await ask(f, 'next'); await answered(f, 'Echo: next');
  const [sys, ...rest] = asked.at(-1);
  assert.ok(sys.content.includes('Brief the council') && rest.at(-1).content.includes('- Echo: remember this'));
  await p.close();
});
test('a website that frames the sidebar gets a blank page', async () => {
  const p = await visit('/attack'); await wait(700);
  const f = sidebar(p);
  assert.ok(f, 'the frame loaded');
  assert.equal(await f.locator('body').isVisible(), false);
  assert.equal(await f.locator('#project option').count(), 0);
  await p.close();
});
test('exam pages are refused, including an exam inside a frame', async () => {
  for (const path of ['/mod/quiz/attempt.php', '/embeds-exam']) {
    const p = await visit(path); await toggle(p); await wait(500);
    assert.equal(sidebar(p), undefined, path);
    await p.close();
  }
});
test('page scripts and content scripts cannot read keys, and the sidebar never gets them', async () => {
  const { p, f } = await open('/keys');
  const seen = await sw.evaluate(async (url) => {
    const [t] = await chrome.tabs.query({ url: `${url}*` });
    const [r] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: async () => {
      const direct = await chrome.storage.local.get(null).then(JSON.stringify, (e) => `refused: ${e.message}`);
      return [direct, JSON.stringify(await chrome.runtime.sendMessage({ type: 'GET_SETTINGS_PUBLIC' }))];
    } });
    return r.result;
  }, p.url());
  assert.match(seen[0], /refused/); assert.match(seen[1], /Unknown message/);
  assert.ok(!JSON.stringify(await f.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_SETTINGS_PUBLIC' }))).includes('sk-secret'));
  await p.close();
});
test('Fix replaces the selected text on the page', async () => {
  const p = await visit('/write'); await wait(300);
  await p.locator('#t').selectText(); await p.keyboard.press('Shift'); await wait(200);
  const box = await p.locator('#t').boundingBox();
  await p.mouse.click(box.x + 232, box.y + box.height + 28); // Fix, in the closed toolbar
  await until(() => asked.at(-1).at(-1).content.includes('Correct spelling'), 'the Fix request');
  await wait(300);
  const y = box.y + box.height + 8;
  for (let dy = 60; dy < 220 && (await p.inputValue('#t')) !== 'We are asking residents.'; dy += 12) await p.mouse.click(box.x + 310, y + dy);
  assert.equal(await p.inputValue('#t'), 'We are asking residents.');
  await p.close();
});
test('the sidebar can be resized, and remembers', async () => {
  const { p, f } = await open('/size');
  const width = () => f.evaluate(() => innerWidth);
  const before = await width();
  await p.mouse.move(1200 - before - 2, 300); await p.mouse.down(); await p.mouse.move(650, 300, { steps: 4 }); await p.mouse.up();
  await until(async () => Math.abs((await width()) - 550) < 4, 'the new width');
  await until(async () => (await stored('extent.sidebarWidth')) === 550, 'the width to be saved');
  await p.close();
});
/** The buttons live in a closed part of the page, so look at their colours. */
async function pixel(p, x, y) {
  const shot = (await p.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString('base64');
  return p.evaluate(async (b) => {
    const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${b}`)).blob());
    const c = new OffscreenCanvas(1, 1).getContext('2d'); c.drawImage(i, 0, 0);
    return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).join();
  }, shot);
}
const YELLOW = '255,203,31', GREEN = '21,128,61', BLUE = '29,95,224';
test('the three circles show, open the right things, and can be swapped for the tab', async () => {
  const p = await visit('/circles');
  await until(async () => (await pixel(p, 1146, 753)) === BLUE, 'the blue circle');
  assert.equal(await pixel(p, 1146, 697), GREEN);
  assert.equal(await pixel(p, 1146, 641), YELLOW);
  const o = await ctx.newPage();
  await o.goto(`chrome-extension://${id}/src/options/options.html`);
  await o.selectOption('#dockStyle', 'tab');
  await p.bringToFront();
  await until(async () => (await pixel(p, 1146, 753)) === '255,255,255', 'the circles to go');
  await o.selectOption('#dockStyle', 'circles');
  await p.bringToFront();
  await until(async () => (await pixel(p, 1146, 753)) === BLUE, 'the circles to return');
  const before = asked.length;
  await p.mouse.click(1161, 697); // green
  await until(() => asked.length > before, 'the screen to be read');
  assert.ok(asked.at(-1).at(-1).images?.[0].length > 1_000);
  await o.close(); await p.close();
});
test('settings save themselves, and a backup restores without keys', async () => {
  const o = await ctx.newPage();
  await o.goto(`chrome-extension://${id}/src/options/options.html`);
  await o.selectOption('#theme', 'dark');
  await until(async () => (await stored('extent.settings')).theme === 'dark', 'the theme to be saved');
  const [file] = await Promise.all([o.waitForEvent('download'), o.click('#export')]);
  const path = await file.path();
  const backup = await readFile(path, 'utf8');
  assert.ok(!backup.includes('sk-secret'));
  const chat = (await stored('extent.convo.p_old')).filter((m) => m.role !== 'error');
  await sw.evaluate(() => chrome.storage.local.remove(['extent.projects', 'extent.convo.p_old']));
  await o.setInputFiles('#import', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
  await o.waitForSelector('#dataNote:has-text("Restored 2 projects")');
  assert.deepEqual((await stored('extent.projects')).map((p) => p.name), ['Old project', 'Flood']);
  assert.equal((await stored('extent.convo.p_old')).length, chat.length);
  assert.equal((await stored('extent.settings')).providers.openai.apiKey, 'sk-secret');
  await o.setInputFiles('#import', { name: 'c.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
  await o.waitForSelector('#dataNote.bad');
  await o.close();
});
/** A pretend Google, put inside the worker. */
async function fakeGoogle() {
  await sw.evaluate(() => {
    const g = globalThis.g = { calls: [], flows: [], grant: true, silent: true, token: 1 };
    const real = globalThis.realFetch ||= globalThis.fetch;
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
    const b64 = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_');
    chrome.identity.launchWebAuthFlow = async ({ url, interactive }) => {
      const q = new URL(url).searchParams;
      g.flows.push({ interactive: Boolean(interactive), scope: q.get('scope'), prompt: q.get('prompt') });
      if (!interactive && !g.silent) throw new Error('User interaction required.');
      return `${q.get('redirect_uri')}#${new URLSearchParams({ state: q.get('state'), access_token: `T${++g.token}`, expires_in: '3600', scope: g.grant ? q.get('scope') : 'openid' })}`;
    };
    globalThis.fetch = async (input, init) => {
      const url = new URL(input);
      if (!/googleapis\.com$/.test(url.hostname)) return real(input, init);
      g.calls.push({ path: url.pathname, q: url.searchParams.get('q'), method: init?.method || 'GET', auth: init?.headers?.Authorization });
      if (url.pathname === '/revoke') return json({});
      if (g.expire) { g.expire = false; return json({ error: { message: 'expired' } }, 401); }
      if (url.pathname.endsWith('/profile')) return json({ emailAddress: 'sam@example.org' });
      if (url.pathname.endsWith('/messages')) return json(url.searchParams.get('q').startsWith('from:nobody') ? {} : { messages: [{ id: 'm1' }] });
      if (url.pathname.endsWith('/m1')) return json({ id: 'm1', threadId: 't1', internalDate: '1798000000000', payload: { mimeType: 'text/plain', headers: [{ name: 'Subject', value: 'Levee inspection' }, { name: 'From', value: 'Dana' }], body: { data: b64('The inspection is on Tuesday at 3.') } } });
      return json({ summary: 'sam@example.org', items: [{ summary: 'Council briefing', start: { dateTime: '2026-12-24T09:00:00-08:00' }, end: { dateTime: '2026-12-24T10:00:00-08:00' }, htmlLink: 'https://www.google.com/calendar/event?eid=1' }] });
    };
  });
}
const google = (fn) => sw.evaluate(fn);
test('Google: set up, connect, and answer from mail and calendar with links to both', async () => {
  await fakeGoogle();
  const o = await ctx.newPage();
  await o.goto(`chrome-extension://${id}/src/options/options.html`);
  assert.match(await o.textContent('#redirect'), new RegExp(`^https://${id}\\.chromiumapp\\.org/$`));
  await o.fill('#clientId', 'not an id'); await o.press('#clientId', 'Tab');
  await o.waitForSelector('#googleNote.bad');
  await o.fill('#clientId', '123-abc.apps.googleusercontent.com'); await o.press('#clientId', 'Tab');
  await o.waitForSelector('#mailBtn');
  await google(() => { g.grant = false; });
  await o.click('#mailBtn');
  await o.waitForSelector('#googleNote.bad:has-text("ticked")');
  assert.equal(await o.textContent('#mailState'), 'Not connected');
  await google(() => { g.grant = true; });
  await o.click('#mailBtn');
  await o.waitForSelector('#mailState:has-text("Connected as sam@example.org")');

  const { p, f } = await open('/google');
  assert.equal(await f.isVisible('#attachCalendar'), false, 'only what is connected is offered');
  await o.bringToFront(); await o.click('#calendarBtn');
  await o.waitForSelector('#calendarState:has-text("Connected")');
  await p.bringToFront();
  await f.waitForSelector('#attachCalendar', { state: 'visible' });
  await f.click('#attachMail'); await f.click('#attachCalendar');
  await ask(f, 'When is the levee inspection?'); await answered(f, 'Echo: When is the levee inspection?');
  const sent = asked.at(-1).at(-1).content;
  assert.ok(sent.includes('Tuesday at 3') && sent.includes('Council briefing'));
  const last = f.locator('.answer').last();
  assert.match(await last.locator('.basis').textContent(), /1 email from the Gmail search “.*”, 1 event in your calendar, .*project/);
  await last.locator('summary').click();
  assert.deepEqual(await last.locator('details a').evaluateAll((a) => a.map((x) => x.href)), ['https://mail.google.com/mail/u/0/#all/t1', 'https://www.google.com/calendar/event?eid=1']);
  const calls = await google(() => g.calls);
  assert.ok(calls.every((c) => c.method === 'GET' && c.auth), 'Extent only ever reads');
  assert.ok((await google(() => g.flows)).every((x) => /^(https:\/\/www\.googleapis\.com\/auth\/(gmail|calendar\.events)\.readonly ?)+$/.test(x.scope)));
  await o.close(); await p.close();
});
test('Google: an expired sign-in renews itself, and says what to do when it cannot', async () => {
  const { p, f } = await open('/renew');
  await f.click('#attachMail');
  await google(() => { g.flows = []; g.expire = true; });
  await ask(f, 'levee one'); await answered(f, 'Echo: levee one');
  assert.deepEqual(await google(() => g.flows.map((x) => [x.interactive, x.prompt])), [[false, 'none']]);
  await google(() => { g.expire = true; g.silent = false; });
  await ask(f, 'levee two');
  await f.waitForSelector('.trouble:has-text("sign in again") button:has-text("Open Settings")');
  await p.close();
});
test('Google: passes stay off the disk and out of backups, and disconnecting revokes them', async () => {
  await google(() => { g.silent = true; });
  const disk = await sw.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
  assert.ok(!/"T\d+"/.test(disk));
  const o = await ctx.newPage();
  await o.goto(`chrome-extension://${id}/src/options/options.html`);
  const [file] = await Promise.all([o.waitForEvent('download'), o.click('#export')]);
  assert.ok(!(await readFile(await file.path(), 'utf8')).includes('googleusercontent'));
  await o.click('#mailBtn'); await o.waitForSelector('#mailState:has-text("Not connected")');
  await o.click('#calendarBtn'); await o.waitForSelector('#calendarState:has-text("Not connected")');
  await until(() => google(() => g.calls.some((c) => c.path === '/revoke')), 'the pass to be revoked');
  assert.deepEqual(await sw.evaluate(() => chrome.storage.session.get('googlePass')), {});
  await o.close();
});
test('after an update, tabs that are already open work without a refresh', async () => {
  await sw.evaluate(async () => { const k = 'extent.settings'; const s = (await chrome.storage.local.get(k))[k]; await chrome.storage.local.set({ [k]: { ...s, theme: 'light' } }); });
  const p = await visit('/open-before');
  await until(async () => (await pixel(p, 1146, 753)) === BLUE, 'the circles');
  await p.evaluate(() => { document.title = 'not reloaded'; });
  // The reload arrow on Extent's card, with Developer mode on.
  const ext = await ctx.newPage();
  await ext.goto('chrome://extensions');
  await ext.evaluate(async (x) => {
    await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
    await chrome.developerPrivate.reload(x, { failQuietly: true });
  }, id);
  await ext.close();
  await wait(1_500);
  await p.bringToFront();
  await until(async () => (await pixel(p, 1146, 753)) === BLUE, 'the circles after the update');
  assert.equal(await p.locator('html > div').count(), 1, 'the old copy removed itself');
  await p.mouse.click(1161, 753); // blue
  const f = await until(() => sidebar(p), 'the sidebar');
  await f.waitForSelector('#input', { state: 'visible' });
  assert.equal(await p.title(), 'not reloaded');
  await p.close();
});
