// Ollama: local models, no key. If it answers 403, start it with
// OLLAMA_ORIGINS=chrome-extension://* so it accepts requests from extensions.
import { request, splitDataUrl } from './util.js';
export const meta = { id: 'ollama', label: 'Ollama (local)', needsKey: false };
const base = (c) => (c.endpoint || 'http://localhost:11434').replace(/\/+$/, '');

export async function chat({ config, messages, signal }) {
  const data = await request('Ollama', `${base(config)}/api/chat`, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.model, stream: false,
      messages: messages.map((m) => ({
        role: m.role, content: m.content, ...(m.image ? { images: [splitDataUrl(m.image).data] } : {}),
      })),
    }),
  });
  const text = data?.message?.content;
  if (!text) throw new Error('Ollama: empty response.');
  return { text };
}
export async function listModels(config) {
  return (await request('Ollama', `${base(config)}/api/tags`)).models.map((m) => m.name);
}
