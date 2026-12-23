// OpenAI Chat Completions.
import { request, stream } from './util.js';
export const meta = { id: 'openai', label: 'OpenAI', needsKey: true };
const headers = (c) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${c.apiKey}` });

export async function chat({ config, messages, signal, onToken }) {
  return stream('OpenAI', 'https://api.openai.com/v1/chat/completions', {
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
  }, (j) => j.choices?.[0]?.delta?.content, onToken);
}
export async function listModels(config) {
  const d = await request('OpenAI', 'https://api.openai.com/v1/models', { headers: headers(config) });
  return d.data.map((m) => m.id).filter((id) => /^(gpt|o\d|chat)/.test(id) && !/audio|image|realtime|transcribe|tts|instruct/.test(id)).sort().reverse();
}
