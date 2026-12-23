/**
 * POST and read a streamed reply. `pick(json)` returns the new text in each event.
 * Handles server-sent events ("data: {...}") and one-JSON-per-line (Ollama).
 */
export async function stream(label, url, init, pick, onToken) {
  const res = await send(label, url, init);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '', text = '';
  const line = (raw) => {
    const l = raw.trim().replace(/^data:\s*/, '');
    if (!l.startsWith('{')) return; // blank, "event: x", "[DONE]"
    const j = JSON.parse(l);
    if (j.error) throw new Error(`${label}: ${j.error.message || j.error}`);
    const t = pick(j);
    if (t) { text += t; onToken?.(t); }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const lines = (buf + value).split('\n');
    buf = lines.pop();
    lines.forEach(line);
  }
  line(buf);
  if (!text) throw new Error(`${label}: empty response.`);
  return { text };
}

export const request = async (label, url, init) => (await send(label, url, init)).json();

async function send(label, url, init) {
  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error(label === 'Ollama' ? "Ollama isn't running, or the endpoint is wrong. Start Ollama and try again." : `${label}: can't connect. Check your internet.`);
  }
  if (res.ok) return res;
  const body = await res.text().catch(() => '');
  let detail = body.slice(0, 300);
  try { const e = JSON.parse(body).error; detail = e?.message || e || detail; } catch { /* not JSON */ }
  if (label === 'Ollama' && res.status === 403) {
    throw new Error('Ollama is blocking browser extensions. In Command Prompt run: setx OLLAMA_ORIGINS "chrome-extension://*" then quit and reopen Ollama.');
  }
  if (res.status === 401) throw new Error(`${label} didn't accept your key. Check it in Settings.`);
  throw new Error(`${label} ${res.status}: ${detail || res.statusText || 'request failed'}`);
}
/** 'data:image/jpeg;base64,AAA' -> { mime, data } */
export function splitDataUrl(url) {
  const m = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(url);
  if (!m) throw new Error('Bad screenshot data.');
  return { mime: m[1], data: m[2] };
}
