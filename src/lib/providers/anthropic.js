// Anthropic Messages API.
import { request, stream, splitDataUrl } from './util.js';
export const meta = { id: 'anthropic', label: 'Anthropic (Claude)', needsKey: true };
const headers = (c) => ({
  'Content-Type': 'application/json', 'x-api-key': c.apiKey, 'anthropic-version': '2023-06-01',
  'anthropic-dangerous-direct-browser-access': 'true',
});

export async function chat({ config, messages, signal, onToken }) {
  return stream('Anthropic', 'https://api.anthropic.com/v1/messages', {
    method: 'POST', signal, headers: headers(config),
    body: JSON.stringify({
      model: config.model,
      max_tokens: 4096,
      stream: true,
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
  }, (j) => (j.delta?.stop_reason === 'max_tokens' ? '\n\n[Cut off at the length limit]' : j.delta?.text), onToken);
}
export async function listModels(config) {
  const d = await request('Anthropic', 'https://api.anthropic.com/v1/models?limit=100', { headers: headers(config) });
  return d.data.map((m) => m.id);
}
