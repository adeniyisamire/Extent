// OpenAI Chat Completions provider.
// Internal message format: [{ role: 'system'|'user'|'assistant', content }]

export const meta = {
  id: 'openai',
  label: 'OpenAI',
  needsKey: true,
};

export async function chat({ config, messages, signal }) {
  if (!config.apiKey) throw new Error('OpenAI: no API key configured.');
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model || 'gpt-4o-mini',
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    }),
  });
  if (!res.ok) {
    const detail = await safeErr(res);
    throw new Error(`OpenAI ${res.status}: ${detail}`);
  }
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('OpenAI: empty response.');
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
