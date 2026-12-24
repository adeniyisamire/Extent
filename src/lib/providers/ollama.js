// Ollama: local models, no key, streamed as one JSON object per line.
import { request, lines, splitDataUrl, ProviderError } from './util.js';
export const meta = { id: 'ollama', label: 'Ollama (on this computer)', needsKey: false };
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
      messages: messages.map((m) => ({
        role: m.role, content: m.content, ...(m.image ? { images: [splitDataUrl(m.image).data] } : {}),
      })),
    }),
  }, config.model);
  let cut = false;
  for await (const line of lines(res)) {
    if (!line.trim()) continue;
    const e = JSON.parse(line);
    if (e.error) throw new ProviderError(`Ollama stopped: ${e.error}`);
    if (e.message?.content) onText(e.message.content);
    if (e.done_reason === 'length') cut = true;
  }
  return { cut };
}
export async function listModels(config) {
  return (await (await call(`${base(config)}/api/tags`)).json()).models.map((m) => m.name);
}
