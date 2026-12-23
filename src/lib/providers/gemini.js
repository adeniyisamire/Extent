// Google Gemini (Generative Language API) provider.
// Roles map: user -> 'user', assistant -> 'model'. System -> systemInstruction.

export const meta = {
  id: 'gemini',
  label: 'Google Gemini',
  needsKey: true,
};

export async function chat({ config, messages, signal }) {
  if (!config.apiKey) throw new Error('Gemini: no API key configured.');
  const model = config.model || 'gemini-1.5-flash';

  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/` +
    `${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents,
      systemInstruction: system ? { parts: [{ text: system }] } : undefined,
    }),
  });
  if (!res.ok) {
    const detail = await safeErr(res);
    throw new Error(`Gemini ${res.status}: ${detail}`);
  }
  const data = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || '')
    .join('');
  if (!text) throw new Error('Gemini: empty response.');
  return { text };
}

async function safeErr(res) {
  try {
    const j = await res.json();
    return j?.error?.message || JSON.stringify(j).slice(0, 300);
  } catch {
    return res.statusText || 'request failed';
  }
}
