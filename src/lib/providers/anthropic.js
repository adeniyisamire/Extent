// Anthropic Messages API.
import { request, splitDataUrl } from './util.js';
export const meta = { id: 'anthropic', label: 'Anthropic (Claude)', needsKey: true };
const headers = (c) => ({
  'Content-Type': 'application/json', 'x-api-key': c.apiKey, 'anthropic-version': '2023-06-01',
  'anthropic-dangerous-direct-browser-access': 'true',
});

export async function chat({ config, messages, signal }) {
  const data = await request('Anthropic', 'https://api.anthropic.com/v1/messages', {
    method: 'POST', signal, headers: headers(config),
    body: JSON.stringify({
      model: config.model,
      max_tokens: 4096,
      system: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n') || undefined,
      messages: messages.filter((m) => m.role !== 'system').map((m) => {
        if (!m.image) return { role: m.role, content: m.content };
        const { mime, data } = splitDataUrl(m.image);
        return { role: m.role, content: [
          { type: 'image', source: { type: 'base64', media_type: mime, data } },
          { type: 'text', text: m.content },
        ] };
      }),
    }),
  });
  const text = (data?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  if (!text) throw new Error('Anthropic: empty response.');
  return { text: data.stop_reason === 'max_tokens' ? `${text}\n\n[Cut off at the length limit]` : text };
}
export async function listModels(config) {
  const d = await request('Anthropic', 'https://api.anthropic.com/v1/models?limit=100', { headers: headers(config) });
  return d.data.map((m) => m.id);
}
