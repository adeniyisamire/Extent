// Pure logic plus each provider's request format, with fetch stubbed.
import assert from 'node:assert/strict';
import '../src/common/exam-guard.js';
import { DEFAULT_SETTINGS, getSettings, redactSettings } from '../src/common/storage.js';
import { runChat, PROVIDERS } from '../src/lib/providers/registry.js';
import { buildWriteMessages } from '../src/lib/writing.js';

for (const u of ['https://school.instructure.com/courses/12/quizzes/34/take', 'https://m.edu/mod/quiz/attempt.php?attempt=1',
  'https://web.respondus.com/x', 'https://a.quiz-lti-iad-prod.instructure.com/taking/1']) assert(extentIsExamPage(u), u);
for (const u of ['https://school.instructure.com/courses/12/quizzes/34', 'https://mail.google.com/', 'https://notproctorio.com/', ''])
  assert(!extentIsExamPage(u), u);

const settings = structuredClone(DEFAULT_SETTINGS);
settings.providers.openai.apiKey = 'k';
assert.equal(redactSettings(settings).providers.openai.apiKey, '');
await assert.rejects(runChat({ settings, messages: [] }), /No AI provider/);
globalThis.chrome = { storage: { local: { get: async () => ({ 'extent.settings': { providers: { openai: { model: 'gpt-4o-mini', apiKey: 'keep' } } } }) } } };
const up = await getSettings();
assert.equal(up.providers.openai.model, DEFAULT_SETTINGS.providers.openai.model);
assert.equal(up.providers.openai.apiKey, 'keep');

const replies = {
  openai: { choices: [{ message: { content: 'hi' } }] }, anthropic: { content: [{ type: 'text', text: 'hi' }] },
  gemini: { candidates: [{ content: { parts: [{ text: 'hi' }] } }] }, ollama: { message: { content: 'hi' } },
};
const image = 'data:image/jpeg;base64,QUJD';
for (const [id, mod] of Object.entries(PROVIDERS)) {
  let sent;
  globalThis.fetch = async (url, init) => { sent = { url, body: init.body }; return new Response(JSON.stringify(replies[id])); };
  const config = { ...DEFAULT_SETTINGS.providers[id], apiKey: 'SECRET' };
  assert.equal((await mod.chat({ config, messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'q', image }] })).text, 'hi');
  assert(sent.body.includes('QUJD'), id + ' sends the image');
  assert(!sent.url.includes('SECRET') && !sent.body.includes('SECRET'), id + ' keeps the key in headers');
}
settings.providers.openai.enabled = settings.providers.ollama.enabled = true;
globalThis.fetch = async (url) => url.includes('openai') ? new Response('{"error":{"message":"down"}}', { status: 503 }) : new Response(JSON.stringify(replies.ollama));
const r = await runChat({ settings, messages: [{ role: 'user', content: 'q' }] });
assert.deepEqual([r.provider, r.fellBack], ['ollama', true]);

assert.throws(() => buildWriteMessages({ action: 'constructor', text: 'x' }));
assert.throws(() => buildWriteMessages({ action: 'write' }));
console.log('unit: all passed');
