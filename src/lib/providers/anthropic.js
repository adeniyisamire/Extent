// Anthropic Messages API provider.
// System messages are hoisted to the top-level `system` field; the rest
// must be user/assistant turns.

export const meta = {
  id: 'anthropic',
  label: 'Anthropic (Claude)',
  needsKey: true,
};

export async function chat({ config, messages, signal }) {
  if (!config.apiKey) throw new Error('Anthropic: no API key configured.');

  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const turns = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role, content: m.content }));

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
      // Required so the browser is allowed to call the API directly.
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: config.model || 'claude-3-5-sonnet-latest',
      max_tokens: 1024,
      system: system || undefined,
      messages: turns,
    }),
  });
  if (!res.ok) {
    const detail = await safeErr(res);
    throw new Error(`Anthropic ${res.status}: ${detail}`);
  }
  const data = await res.json();
  const text = (data?.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
  if (!text) throw new Error('Anthropic: empty response.');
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
