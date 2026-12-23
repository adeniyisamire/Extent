// Ollama provider — local models, no key required.
// Default endpoint http://localhost:11434. The user's machine must be running
// `ollama serve`. Note: localhost requests from an extension need the endpoint
// to allow the extension origin (OLLAMA_ORIGINS) in some setups.

export const meta = {
  id: 'ollama',
  label: 'Ollama (local)',
  needsKey: false,
};

export async function chat({ config, messages, signal }) {
  const endpoint = (config.endpoint || 'http://localhost:11434').replace(/\/$/, '');
  const res = await fetch(`${endpoint}/api/chat`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.model || 'llama3.1',
      stream: false,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    }),
  });
  if (!res.ok) {
    const detail = await safeErr(res);
    throw new Error(`Ollama ${res.status}: ${detail}`);
  }
  const data = await res.json();
  const text = data?.message?.content;
  if (!text) throw new Error('Ollama: empty response.');
  return { text };
}

async function safeErr(res) {
  try {
    return (await res.text()).slice(0, 300);
  } catch {
    return res.statusText || 'request failed';
  }
}
