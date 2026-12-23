export async function request(label, url, init) {
  const res = await fetch(url, init);
  if (res.ok) return res.json();
  const body = await res.text().catch(() => '');
  let detail = body.slice(0, 300);
  try { const e = JSON.parse(body).error; detail = e?.message || e || detail; } catch { /* not JSON */ }
  throw new Error(`${label} ${res.status}: ${detail || res.statusText || 'request failed'}`);
}
/** 'data:image/jpeg;base64,AAA' -> { mime, data } */
export function splitDataUrl(url) {
  const m = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(url);
  if (!m) throw new Error('Bad screenshot data.');
  return { mime: m[1], data: m[2] };
}
