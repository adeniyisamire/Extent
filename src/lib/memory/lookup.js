// Works out what to look for in Gmail and Calendar. The AI suggests a search;
// everything it returns is checked, and a sensible default is used if it is no
// good. All it can do is choose which of the user's own items are read.
const DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, '0');
export const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = (now) => now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

const STOP = new Set('a an and any about are as at be by can could did do does email emails for from get give got has have he her him his how i in inbox is it its latest mail mails me message messages my new of on or our recent send sent she should show so tell that the their them there they this to today was we were what when where which who why will with write you your find need needs reply answer summarize summary say said last week month yesterday tomorrow'.split(' '));

export function lookupMessages({ question, history = [], mail, calendar, now = new Date() }) {
  const days = [-1, 0, 1, 2, 3, 4, 5, 6, 7].map((n) => new Date(now.getTime() + n * DAY));
  const fields = [
    mail && '"mail": a Gmail search. Use operators such as from:dana, subject:invoice, is:unread, has:attachment, newer_than:7d, after:2026/01/31, and plain words. Keep it short: names and topics, not the whole question.',
    calendar && '"from" and "to": the first and last day to look at, as YYYY-MM-DD.',
  ].filter(Boolean).join('\n');
  const example = JSON.stringify({ ...(mail ? { mail: 'from:dana budget newer_than:30d' } : {}), ...(calendar ? { from: isoDay(now), to: isoDay(days[8]) } : {}) });
  const before = history.filter((m) => m.role === 'user').slice(-3, -1).map((m) => `Earlier question: ${m.content.slice(0, 300)}\n`).join('');
  return [
    { role: 'system', content: `Turn the question into a search of the user's own ${[mail && 'email', calendar && 'calendar'].filter(Boolean).join(' and ')}. Reply with one JSON object and nothing else.\n${fields}\nToday is ${today(now)}. Dates: ${days.map((d) => `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${isoDay(d)}`).join(', ')}.\nExample of the form: ${example}` },
    { role: 'user', content: `${before}Question: ${question.slice(0, 1_000)}` },
  ];
}

/** Words worth searching for, as "any of these". Used when the first search finds nothing. */
export function looseSearch(question) {
  const words = [...new Set((question.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]{2,}/gu) || []).filter((w) => !STOP.has(w.toLowerCase())))].slice(0, 6);
  return words.length ? `{${words.join(' ')}} newer_than:1y` : 'in:inbox newer_than:14d';
}

export function readLookup(reply, { question, now = new Date() }) {
  let got = {};
  try { got = JSON.parse(/\{[\s\S]*\}/.exec(reply)?.[0] || '{}'); } catch { /* use the defaults */ }
  const mail = typeof got.mail === 'string' ? got.mail.replace(/[\r\n]+/g, ' ').trim().slice(0, 200) : '';
  const day = (v) => { // local midnight, and only for a real date
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v || '');
    const d = m && new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d && isoDay(d) === v ? d : null;
  };
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let from = day(got.from), to = day(got.to);
  if (!from && !to) { from = midnight; to = new Date(midnight.getTime() + 7 * DAY); }
  from ||= to; to ||= from;
  if (to < from) [from, to] = [to, from];
  to = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1); // through the end of the last day
  if (to - from > 93 * DAY) to = new Date(from.getTime() + 93 * DAY);
  return { mail: mail || looseSearch(question), from, to };
}
