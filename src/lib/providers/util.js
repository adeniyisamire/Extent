// Shared request, streaming and error handling for every provider.

export class ProviderError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

/** fetch() that turns failures into messages a person can act on. */
export async function request(label, url, init = {}, model = '') {
  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError') throw e;
    throw new ProviderError(`Couldn't reach ${label} at ${new URL(url).host}. Check that it is running and that you are online.`);
  }
  if (res.ok) return res;
  const body = await res.text().catch(() => '');
  let detail = body.slice(0, 300);
  try { const e = JSON.parse(body).error; detail = e?.message || e || detail; } catch { /* not JSON */ }
  const hint = {
    401: 'rejected the API key. Check it in Settings.',
    403: 'refused the request. The key may not have access.',
    404: `doesn't offer the model "${model}". Choose another in Settings.`,
    413: 'says this is too long. Ask without the page or start a new chat.',
    429: 'says you have hit a limit or run out of credit.',
  }[res.status] || `returned an error (${res.status}).`;
  throw new ProviderError(`${label} ${hint}${detail ? `\n${detail}` : ''}`, res.status);
}

/** Yields complete lines from a response as they arrive. */
export async function* lines(res) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const parts = (rest + value).split(/\r?\n/);
      rest = parts.pop();
      yield* parts;
    }
    if (rest) yield rest;
  } finally {
    reader.cancel().catch(() => {});
  }
}

/** Yields the JSON payload of each server-sent event. */
export async function* events(res) {
  for await (const line of lines(res)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (data === '[DONE]') return;
    if (data) yield JSON.parse(data);
  }
}

/** 'data:image/jpeg;base64,AAA' -> { mime, data } */
export function splitDataUrl(url) {
  const m = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(url);
  if (!m) throw new Error('Bad screenshot data.');
  return { mime: m[1], data: m[2] };
}
