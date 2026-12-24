// OpenAI Chat Completions, streamed.
import { request, events, ProviderError } from './util.js';
export const meta = { id: 'openai', label: 'OpenAI', needsKey: true, keyUrl: 'https://platform.openai.com/api-keys' };
const headers = (c) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${c.apiKey}` });

export async function chat({ config, messages, signal, onText }) {
  const res = await request('OpenAI', 'https://api.openai.com/v1/chat/completions', {
    method: 'POST', signal, headers: headers(config),
    body: JSON.stringify({
      model: config.model,
      stream: true,
      messages: messages.map((m) => ({
        role: m.role,
        content: m.image
          ? [{ type: 'text', text: m.content }, { type: 'image_url', image_url: { url: m.image } }]
          : m.content,
      })),
    }),
  }, config.model);
  let cut = false;
  for await (const e of events(res)) {
    onText(''); // still working, even if only thinking
    if (e.error) throw new ProviderError(`OpenAI stopped: ${e.error.message}`);
    const c = e.choices?.[0];
    if (c?.delta?.content) onText(c.delta.content);
    if (c?.finish_reason === 'length') cut = true;
  }
  return { cut };
}
export async function listModels(config) {
  const d = await (await request('OpenAI', 'https://api.openai.com/v1/models', { headers: headers(config) })).json();
  return d.data.map((m) => m.id).filter((id) => /^(gpt|o\d|chat)/.test(id) && !/audio|image|realtime|transcribe|tts|instruct/.test(id)).sort().reverse();
}
