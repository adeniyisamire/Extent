// Ollama: local models, no key, streamed as one JSON object per line.
import { request, lines, splitDataUrl, ProviderError } from './util.js';
export const meta = { id: 'ollama', label: 'Ollama (on this computer)', needsKey: false, slow: true };
const base = (c) => (c.endpoint || 'http://localhost:11434').replace(/\/+$/, '');
const HELP = 'Ollama refused the request. Restart it with OLLAMA_ORIGINS=chrome-extension://* so that it accepts requests from extensions.';

async function call(url, init, model) {
  try { return await request('Ollama', url, init, model); }
  catch (e) { if (e.status === 403) throw new ProviderError(HELP, 403); throw e; }
}
export async function chat({ config, messages, signal, onText }) {
  const res = await call(`${base(config)}/api/chat`, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.model, stream: true,
      // Ollama's own limit is small, and it drops what doesn't fit without saying so.
      options: { num_ctx: messages.reduce((n, m) => n + m.content.length, 0) > 16_000 ? 16_384 : 8_192 },
      messages: messages.map((m) => ({
        role: m.role, content: m.content, ...(m.image ? { images: [splitDataUrl(m.image).data] } : {}),
      })),
    }),
  }, config.model);
  let cut = false;
  for await (const line of lines(res)) {
    if (!line.trim()) continue;
    const e = JSON.parse(line);
    onText(''); // still working, even if only thinking
    if (e.error) throw new ProviderError(`Ollama stopped: ${e.error}`);
    if (e.message?.content) onText(e.message.content);
    if (e.done_reason === 'length') cut = true;
  }
  return { cut };
}
export async function listModels(config) {
  const { models } = await (await call(`${base(config)}/api/tags`)).json();
  // Search-only models can't chat. The largest comes first: it is usually the most capable.
  return models.filter((m) => !/embed|minilm|bge-|bert/i.test(`${m.name} ${m.details?.family || ''}`)).sort((a, b) => (b.size || 0) - (a.size || 0)).map((m) => m.name);
}
