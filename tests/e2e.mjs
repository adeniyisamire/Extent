// Loads the real extension in Chromium. A local mock stands in for the AI.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ext = path.resolve(import.meta.dirname, '..');
const shots = process.env.SHOTS;
const calls = [];
let hungUp = false;
const server = http.createServer((req, res) => {
  let b = '';
  req.on('data', (d) => (b += d)).on('end', () => {
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'mock' }] }));
    if (req.url === '/api/chat') {
      const body = JSON.parse(b); calls.push(body);
      const q = body.messages.at(-1).content;
      const reply = q.includes('Rewrite the text') ? 'BETTER TEXT' : q.includes('Write what') ? 'DRAFTED TEXT' : 'MOCK ANSWER';
      const [one, two] = reply.split(/(?<= )/);
      const line = (t) => JSON.stringify({ message: { content: t } }) + '\n';
      if (q === 'long') { const t = setInterval(() => res.write(line('blah ')), 50); return res.on('close', () => { clearInterval(t); hungUp = true; }); }
      return void setTimeout(() => { res.write(line(one)); setTimeout(() => res.end(line(two)), 400); }, q === 'slow' ? 40000 : 0);
    }
    // Strict CSP, like many real sites.
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; require-trusted-types-for 'script'");
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><title>Test page</title><main><h1>Photosynthesis notes</h1><p id=p>What gas do plants absorb? The answer is carbon dioxide.</p>
      <textarea id=t rows=3 cols=50>pls fix this bad sentence</textarea><div id=ce contenteditable>editable words here</div></main>`);
  });
}).listen(0);
await new Promise((r) => server.once('listening', r));
const base = `http://localhost:${server.address().port}`;

const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium', viewport: { width: 1200, height: 800 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const step = (n) => console.log('  ok', n);
const until = async (fn, what) => { for (let i = 0; i < 60; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error('Timed out: ' + what); };
try {
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  const id = sw.url().split('/')[2];
  const errors = [];
  ctx.on('weberror', (e) => errors.push(e.error().message));

  const early = await ctx.newPage();
  await early.close();

  const opt = await ctx.newPage();
  await opt.goto(`chrome-extension://${id}/src/options/options.html`);
  const box = opt.locator('.provider[data-id=ollama]');
  await box.locator('.p-enabled').check();
  await box.locator('.p-endpoint').fill(base);
  await box.getByText('Test and save').click();
  await box.getByText('Connected and saved. Using mock.').waitFor();
  assert.equal(await opt.inputValue('#activeProvider'), 'ollama');
  const oa = opt.locator('.provider[data-id=openai]');
  await oa.locator('.p-enabled').check();
  await oa.getByText('needs a key').waitFor();
  await oa.getByText('Test and save').click();
  await oa.getByText('Paste your OpenAI key first').waitFor();
  if (shots) await opt.screenshot({ path: `${shots}/options2.png`, fullPage: true });
  await oa.locator('.p-enabled').uncheck();
  if (shots) await opt.screenshot({ path: `${shots}/options.png` });
  step('settings save, and the connection test works');

  const page = await ctx.newPage();
  await page.goto(base);
  await page.waitForTimeout(500);
  if (shots) await page.screenshot({ path: `${shots}/dock.png` });
  const X = 1161, EYE = 697, PEN = 641, HIDE = 597;

  // Rewrite inside a textarea
  await page.click('#t'); await page.keyboard.press('Control+A'); await page.locator('#t').dispatchEvent('mouseup');
  await page.waitForTimeout(200);
  if (shots) await page.screenshot({ path: `${shots}/bar.png` });
  const r = await page.locator('#t').boundingBox();
  await page.mouse.click(r.x + 100, r.y + r.height + 28);
  await until(() => calls.length === 1, 'rewrite call');
  await page.waitForTimeout(800);
  if (shots) await page.screenshot({ path: `${shots}/card.png` });
  assert(calls[0].messages.at(-1).content.includes('pls fix this bad sentence'));
  // The main button is the card's bottom-right one; find it by probing upward.
  for (let y = r.y + r.height + 200; y > r.y + r.height + 60 && (await page.inputValue('#t')) !== 'BETTER TEXT'; y -= 12) await page.mouse.click(r.x + 300, y);
  assert.equal(await page.inputValue('#t'), 'BETTER TEXT');
  step('rewrite replaces selected text');

  // Write into a contenteditable box
  await page.click('#ce'); await page.keyboard.press('End');
  await page.mouse.click(X, PEN);
  await page.keyboard.type('a short note');
  await page.waitForTimeout(100);
  for (let y = 770; y > 560 && calls.length < 2; y -= 10) { await page.mouse.click(1080, y); await page.waitForTimeout(60); }
  await until(() => calls.length === 2, 'write call');
  await page.waitForTimeout(800);
  if (shots) await page.screenshot({ path: `${shots}/write.png` });
  for (let y = 760; y > 690 && !(await page.innerText('#ce')).includes('DRAFTED'); y -= 8) await page.mouse.click(1085, y);
  assert.match(await page.innerText('#ce'), /editable words hereDRAFTED TEXT/);
  step('writer inserts a draft into the box you were in');

  // Read my screen
  await page.mouse.click(X, EYE);
  await until(() => calls.length === 3, 'read-screen call');
  const m = calls[2].messages;
  assert(m[0].content.includes('carbon dioxide'), 'page text sent');
  assert(m.at(-1).images?.[0].length > 1000, 'screenshot sent');
  if (shots) (await import('node:fs')).writeFileSync(`${shots}/sent.jpg`, Buffer.from(m.at(-1).images[0], 'base64'));
  const side = page.frames().find((f) => f.url().includes('sidebar.html'));
  await side.getByText('MOCK ANSWER').waitFor();
  step('read-my-screen sends page text and a screenshot, and answers');

  await side.click('#newProjectBtn');
  await side.fill('#pfName', 'Biology'); await side.fill('#pfGoal', 'Pass the unit'); await side.fill('#pfNotes', 'Prefers short answers');
  await side.click('#projectForm button[type=submit]');
  await side.locator('#projectSelect option', { hasText: 'Biology' }).waitFor({ state: 'attached' });
  await side.uncheck('#attachScreen');
  await side.fill('#input', 'hello'); await side.press('#input', 'Enter');
  await until(() => calls.length === 4, 'project chat');
  assert(calls[3].messages[0].content.includes('Pass the unit') && calls[3].messages[0].content.includes('Prefers short answers'));
  assert(!calls[3].messages.at(-1).images);
  await side.getByText('MOCK ANSWER').waitFor();
  if (shots) await page.screenshot({ path: `${shots}/sidebar.png` });
  step('projects: create, set goal and notes, and the AI receives them');
  await side.fill('#input', 'long'); await side.press('#input', 'Enter');
  await side.getByText('blah blah').waitFor();
  await side.click('#sendBtn');
  await until(() => hungUp, 'stop reaches the provider');
  assert.equal(await side.innerText('#sendBtn'), 'Send');
  step('answers stream in, and Stop works');
  if (process.env.SLOW) {
    await side.fill('#input', 'slow'); await side.press('#input', 'Enter');
    await side.getByText('MOCK ANSWER').nth(1).waitFor({ timeout: 60000 });
    step('a model that takes 40 seconds to start still answers');
  }
  const n = calls.length;
  await side.click('#closeBtn');

  // Isolation: page script can't press the buttons; content scripts can't read keys.
  const blocked = await sw.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url: url + '/*' });
    const [x] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: async () => { try { await chrome.storage.local.get(null); return 'readable'; } catch { return 'blocked'; } } });
    return x.result;
  }, base);
  assert.equal(blocked, 'blocked');
  step('API keys are unreachable from web pages');

  await page.mouse.move(X, EYE); await page.mouse.click(X, HIDE); await page.waitForTimeout(200); await page.reload(); await page.waitForTimeout(400);
  await page.mouse.click(X, EYE); await page.waitForTimeout(500);
  assert.equal(calls.length, n);
  step('icons can be hidden per site');
  await sw.evaluate(() => chrome.storage.local.remove('extent.dockHiddenHosts'));

  await page.goto(base + '/courses/1/quizzes/2/take'); await page.waitForTimeout(500);
  await page.mouse.click(X, EYE); await page.waitForTimeout(500);
  await sw.evaluate(async (url) => { const [tab] = await chrome.tabs.query({ url: url + '/*' }); chrome.action.onClicked.dispatch?.(tab); }, base);
  await page.waitForTimeout(400);
  assert(!page.frames().some((f) => f.url().includes('sidebar.html')));
  assert.equal(calls.length, n);
  step('switched off on quiz pages');
  assert.deepEqual(errors, []);
  step('no page errors');
} catch (e) {
  if (shots) await ctx.pages().at(-1).screenshot({ path: `${shots}/fail.png` }).catch(() => {});
  throw e;
} finally { await ctx.close(); server.close(); }
