// Google Gemini API, streamed. The key goes in a header, never in the URL.
import { request, events, splitDataUrl, ProviderError } from './util.js';
export const meta = { id: 'gemini', label: 'Google Gemini', needsKey: true, keyUrl: 'https://aistudio.google.com/apikey' };
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const headers = (c) => ({ 'Content-Type': 'application/json', 'x-goog-api-key': c.apiKey });

export async function chat({ config, messages, signal, onText }) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const res = await request('Gemini', `${BASE}/${encodeURIComponent(config.model)}:streamGenerateContent?alt=sse`, {
    method: 'POST', signal, headers: headers(config),
    body: JSON.stringify({
      systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      contents: messages.filter((m) => m.role !== 'system').map((m) => {
        const parts = [{ text: m.content }];
        if (m.image) { const { mime, data } = splitDataUrl(m.image); parts.unshift({ inlineData: { mimeType: mime, data } }); }
        return { role: m.role === 'assistant' ? 'model' : 'user', parts };
      }),
    }),
  }, config.model);
  let cut = false;
  for await (const e of events(res)) {
    onText(''); // still working, even if only thinking
    if (e.error) throw new ProviderError(`Gemini stopped: ${e.error.message}`);
    if (e.promptFeedback?.blockReason) throw new ProviderError(`Gemini declined this request (${e.promptFeedback.blockReason}).`);
    const c = e.candidates?.[0];
    const text = (c?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    if (text) onText(text);
    if (c?.finishReason === 'MAX_TOKENS') cut = true;
  }
  return { cut };
}
export async function listModels(config) {
  const d = await (await request('Gemini', `${BASE}?pageSize=200`, { headers: headers(config) })).json();
  return d.models.filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => m.name.replace('models/', ''));
}
