// Google Gemini API. The key goes in a header, never in the URL.
import { request, stream, splitDataUrl } from './util.js';
export const meta = { id: 'gemini', label: 'Google Gemini', needsKey: true };
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const headers = (c) => ({ 'Content-Type': 'application/json', 'x-goog-api-key': c.apiKey });

export async function chat({ config, messages, signal, onToken }) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  return stream('Gemini', `${BASE}/${encodeURIComponent(config.model)}:streamGenerateContent?alt=sse`, {
    method: 'POST', signal, headers: headers(config),
    body: JSON.stringify({
      systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      contents: messages.filter((m) => m.role !== 'system').map((m) => {
        const parts = [{ text: m.content }];
        if (m.image) { const { mime, data } = splitDataUrl(m.image); parts.unshift({ inlineData: { mimeType: mime, data } }); }
        return { role: m.role === 'assistant' ? 'model' : 'user', parts };
      }),
    }),
  }, (j) => (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join(''), onToken);
}
export async function listModels(config) {
  const d = await request('Gemini', `${BASE}?pageSize=200`, { headers: headers(config) });
  return d.models.filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => m.name.replace('models/', ''));
}
