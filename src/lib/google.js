// Gmail and Google Calendar, read-only. Service worker only.
//
// Signing in uses the user's own Google client (see Settings). Google gives out
// passes that last an hour. They are kept in memory only, and renewed quietly
// while the user is signed in to Google in this browser.
const KEY = 'extent.google'; // { clientId, account, mail, calendar }
const PASS = 'googlePass'; // { token, until, scopes } in session storage, never on disk

export const SERVICES = {
  mail: { label: 'Gmail', scope: 'https://www.googleapis.com/auth/gmail.readonly' },
  calendar: { label: 'Google Calendar', scope: 'https://www.googleapis.com/auth/calendar.events.readonly' },
};
const MAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const CALENDAR = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

export const googleState = async () => ({ clientId: '', account: '', mail: false, calendar: false, ...(await chrome.storage.local.get(KEY))[KEY] });
const setState = async (change) => chrome.storage.local.set({ [KEY]: { ...(await googleState()), ...change } });

export async function setClientId(raw) {
  const clientId = String(raw || '').trim();
  if (clientId && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) {
    throw new Error("That isn't a client ID. It ends in .apps.googleusercontent.com");
  }
  await chrome.storage.session.remove(PASS);
  await setState({ clientId, account: '', mail: false, calendar: false });
}

// ---- Signing in ------------------------------------------------------------
async function signIn(services, interactive) {
  const { clientId, account } = await googleState();
  if (!clientId) throw new Error('Google is not set up yet. Open Settings to add it.');
  const scopes = services.map((s) => SERVICES[s].scope);
  const state = crypto.randomUUID();
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: clientId, redirect_uri: chrome.identity.getRedirectURL(), response_type: 'token',
    scope: scopes.join(' '), state, include_granted_scopes: 'true',
    ...(account ? { login_hint: account } : {}), ...(interactive ? {} : { prompt: 'none' }),
  })}`;
  let back;
  try {
    back = await chrome.identity.launchWebAuthFlow(interactive ? { url, interactive } : { url, interactive, abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 10_000 });
  } catch (e) {
    throw new Error(interactive ? `Google sign-in didn't finish. ${e.message}` : 'Google needs you to sign in again. Open Settings and press Connect.');
  }
  const got = new URLSearchParams(new URL(back).hash.slice(1));
  if (got.get('state') !== state) throw new Error('Google sent back an unexpected answer. Try again.');
  if (got.get('error')) {
    if (!interactive) throw new Error('Google needs you to sign in again. Open Settings and press Connect.');
    throw new Error(got.get('error') === 'access_denied' ? 'Access was not given. Is your address in the list of test users?' : `Google said: ${got.get('error')}`);
  }
  const granted = (got.get('scope') || '').split(' ');
  const pass = { token: got.get('access_token'), until: Date.now() + (Number(got.get('expires_in')) - 60) * 1_000, scopes: granted };
  await chrome.storage.session.set({ [PASS]: pass });
  return pass;
}
async function getPass(service, fresh = false) {
  const pass = (await chrome.storage.session.get(PASS))[PASS];
  if (!fresh && pass?.until > Date.now() && pass.scopes.includes(SERVICES[service].scope)) return pass;
  const s = await googleState();
  return signIn(Object.keys(SERVICES).filter((x) => s[x] || x === service), false);
}

async function api(service, url) {
  for (let attempt = 0; ; attempt++) {
    const pass = await getPass(service, attempt > 0);
    let res;
    try { res = await fetch(url, { headers: { Authorization: `Bearer ${pass.token}` }, signal: AbortSignal.timeout(20_000) }); }
    catch { throw new Error(`Couldn't reach ${SERVICES[service].label}. Check that you are online.`); }
    if (res.ok) return res.json();
    if (res.status === 401 && attempt === 0) continue; // the pass ran out early
    const error = (await res.json().catch(() => null))?.error;
    if (res.status === 403 && /disabled|has not been used/i.test(error?.message || '')) {
      throw new Error(`The ${SERVICES[service].label} API is turned off in your Google project. Turn it on, wait a few minutes, then try again.`);
    }
    throw new Error(`${SERVICES[service].label} returned an error (${res.status}).${error?.message ? `\n${error.message}` : ''}`);
  }
}

/** Signs in, then proves it by reading something. Only then is it marked connected. */
export async function connect(service) {
  if (!Object.hasOwn(SERVICES, service)) throw new Error('Unknown service.');
  const s = await googleState();
  const pass = await signIn(Object.keys(SERVICES).filter((x) => s[x] || x === service), true);
  if (!pass.scopes.includes(SERVICES[service].scope)) throw new Error(`Google signed you in, but the box for reading ${SERVICES[service].label} wasn't ticked. Connect again and tick it.`);
  const account = service === 'mail'
    ? (await api('mail', `${MAIL}/profile`)).emailAddress
    : (await api('calendar', `${CALENDAR}?maxResults=1`)).summary;
  await setState({ [service]: true, account: account || s.account });
  return { account };
}
export async function disconnect(service) {
  await setState({ [service]: false });
  const s = await googleState();
  if (s.mail || s.calendar) return;
  const pass = (await chrome.storage.session.get(PASS))[PASS];
  await chrome.storage.session.remove(PASS);
  await setState({ account: '' });
  if (pass) await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: pass.token }) }).catch(() => {});
}

// ---- Reading mail ----------------------------------------------------------
function decode(data) {
  const bytes = Uint8Array.from(atob(data.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('windows-1252').decode(bytes); }
}
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', euro: '€', pound: '£', zwnj: '', shy: '' };
/** Plain text from an HTML email. A worker has no DOM, and the result is only ever text. */
export function htmlToText(html) {
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, ' ')
    .replace(/&(#x?[\da-f]+|\w+);/gi, (all, code) => {
      if (code[0] !== '#') return NAMED[code.toLowerCase()] ?? all;
      const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    });
}
const parts = (p, out = []) => { if (p) { out.push(p); for (const c of p.parts || []) parts(c, out); } return out; };
/** The new part of an email: earlier messages quoted beneath it are cut. */
function newest(text) {
  const kept = text.replace(/[ \t\u00a0\u200b-\u200d\ufeff\u034f]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const cut = kept.search(/\n(On [^\n]{5,120}(\n[^\n]{1,120})?wrote:|-{2,} ?Original Message ?-{2,}|_{10,}\nFrom:)/i);
  return (cut > 0 ? kept.slice(0, cut) : kept).split('\n').filter((l) => !l.startsWith('>')).join('\n').trim();
}
export function readMessage(m) {
  const head = (name) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value || '';
  const all = parts(m.payload);
  const body = (type) => all.filter((p) => p.mimeType === type && !p.filename && p.body?.data).map((p) => decode(p.body.data)).join('\n');
  const text = newest(body('text/plain') || htmlToText(body('text/html'))) || htmlToText(m.snippet || '');
  return {
    title: head('subject') || '(no subject)', from: head('from'), to: head('to'),
    date: new Date(Number(m.internalDate)), unread: Boolean(m.labelIds?.includes('UNREAD')),
    files: all.map((p) => p.filename).filter(Boolean), text: text.slice(0, 2_500),
    url: `https://mail.google.com/mail/u/0/#all/${m.threadId || m.id}`,
  };
}
export async function findMail(query, max = 8) {
  const found = (await api('mail', `${MAIL}/messages?${new URLSearchParams({ q: query, maxResults: max })}`)).messages || [];
  return (await Promise.all(found.map((m) => api('mail', `${MAIL}/messages/${encodeURIComponent(m.id)}?format=full`)))).map(readMessage);
}

// ---- Reading the calendar --------------------------------------------------
export async function findEvents(from, to) {
  const d = await api('calendar', `${CALENDAR}?${new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: 60 })}`);
  return (d.items || []).filter((e) => e.status !== 'cancelled').map((e) => ({
    title: e.summary || '(no title)', allDay: Boolean(e.start?.date),
    start: e.start?.dateTime || e.start?.date, end: e.end?.dateTime || e.end?.date,
    where: e.location || '', who: (e.attendees || []).filter((a) => !a.self).map((a) => a.displayName || a.email).slice(0, 12),
    about: htmlToText(e.description || '').trim().slice(0, 300),
    url: /^https:\/\/(www|calendar)\.google\.com\//.test(e.htmlLink) ? e.htmlLink : '',
  }));
}
