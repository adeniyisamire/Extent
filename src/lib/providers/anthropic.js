// Anthropic Messages API, streamed.
import { request, events, splitDataUrl, ProviderError } from './util.js';
export const meta = { id: 'anthropic', label: 'Anthropic (Claude)', needsKey: true, keyUrl: 'https://console.anthropic.com/settings/keys' };
const headers = (c) => ({
  'Content-Type': 'application/json', 'x-api-key': c.apiKey, 'anthropic-version': '2023-06-01',
  'anthropic-dangerous-direct-browser-access': 'true',
});

export async function chat({ config, messages, signal, onText }) {
  const res = await request('Anthropic', 'https://api.anthropic.com/v1/messages', {
    method: 'POST', signal, headers: headers(config),
    body: JSON.stringify({
      model: config.model,
      max_tokens: 8192,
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
  }, config.model);
  let cut = false;
  for await (const e of events(res)) {
    onText(''); // still working, even if only thinking
    if (e.type === 'error') throw new ProviderError(`Anthropic stopped: ${e.error?.message || 'unknown error'}`, e.error?.type === 'overloaded_error' ? 529 : 0);
    if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') onText(e.delta.text);
    if (e.type === 'message_delta' && e.delta?.stop_reason === 'max_tokens') cut = true;
  }
  return { cut };
}
export async function listModels(config) {
  const d = await (await request('Anthropic', 'https://api.anthropic.com/v1/models?limit=100', { headers: headers(config) })).json();
  return d.data.map((m) => m.id);
}
