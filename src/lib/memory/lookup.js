// Works out what to look for in Gmail and Calendar.
//
// Small models are bad at this: they add filters nobody asked for and get dates
// wrong, which hides the very email someone wants. So code handles whatever it
// can, the AI is asked only for the rest, and its answer is checked against the
// question. All it can do is choose which of the user's own items are read.
const DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, '0');
export const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const longDay = (d) => d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
const shift = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

const STOP = new Set(`a an and any about are as at be been by can could did do does each email emails for from get gets give got has have he her him his how i in
inbox is it its latest mail mails me mention mentioned message messages my new newest of on one or our recent send sent she should show so tell that the their them there they
this to was we were what when where which who whom whose why will with would write wrote you your find need needs reply replies respond answer summarize summary say says said
last next week weeks month months year yesterday today tonight tomorrow morning afternoon evening unread wants want read all other person people
monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december
am free busy available calendar schedule scheduled event events agenda plan plans planned soon back still yet already lately ever today's tomorrow's going happening prepare
anything something everything important urgent just please help know think look check see time date day days`.split(/\s+/));
/** The names and topics in a question. */
const topics = (q) => [...new Set((q.match(/[\p{L}\p{N}][\p{L}\p{N}'’&.-]*[\p{L}\p{N}]/gu) || []).map((w) => w.replace(/['’]s$/, '')).filter((w) => w.length > 1 && !STOP.has(w.toLowerCase())))].slice(0, 6);

const INBOX = 'in:inbox newer_than:14d -category:promotions -category:social';

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** Days named in plain words, as [first, last], or null. */
export function daysIn(question, now) {
  const q = question.toLowerCase(), has = (re) => re.test(q), t = shift(now, 0);
  const toSunday = (7 - t.getDay()) % 7;
  const n = /\bnext (\d{1,2}) days\b/.exec(q);
  if (n) return [t, shift(t, Number(n[1]))];
  const found = [];
  if (has(/\b(today|tonight|this (morning|afternoon|evening))\b/)) found.push([t, t]);
  if (has(/\btomorrow\b/)) found.push([shift(t, 1), shift(t, 1)]);
  if (has(/\byesterday\b/)) found.push([shift(t, -1), shift(t, -1)]);
  if (has(/\bnext week\b/)) found.push([shift(t, toSunday + 1), shift(t, toSunday + 7)]);
  if (has(/\bthis week\b/)) found.push([t, shift(t, toSunday)]);
  if (has(/\blast week\b/)) found.push([shift(t, toSunday - 13), shift(t, toSunday - 7)]);
  if (has(/\bweekend\b/)) found.push([shift(t, t.getDay() === 0 ? 0 : 6 - t.getDay()), shift(t, toSunday)]);
  WEEKDAYS.forEach((name, i) => {
    const m = new RegExp(`\\b(last |next )?${name}\\b`).exec(q);
    if (!m) return;
    const ahead = (i - t.getDay() + 7) % 7;
    const at = m[1] === 'last ' ? ahead - 7 : ahead;
    // "next Friday" means different things to different people, so show both.
    found.push([shift(t, at), shift(t, m[1] === 'next ' ? at + 7 : at)]);
  });
  if (!found.length) return null;
  return [new Date(Math.min(...found.map((f) => +f[0]))), new Date(Math.max(...found.map((f) => +f[1])))];
}
const hasDate = (q) => /\d/.test(q) || /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/i.test(q);

/** True if the AI is needed: to search mail by topic, or to read a written date. */
export const needsAi = ({ question, mail, calendar, now = new Date() }) => Boolean((mail && topics(question).length) || (calendar && !daysIn(question, now) && hasDate(question)));

export function lookupMessages({ question, history = [], mail, calendar, now = new Date() }) {
  const days = Array.from({ length: 9 }, (_, n) => shift(now, n - 1));
  const before = history.filter((m) => m.role === 'user').slice(-3, -1).map((m) => `Earlier question: ${m.content.slice(0, 300)}\n`).join('');
  const examples = [
    ['Did Priya reply about the venue?', { mail: 'from:priya venue', from: null, to: null }],
    ['What did the bank say on November 3?', { mail: 'bank', from: `${now.getFullYear()}-11-03`, to: `${now.getFullYear()}-11-03` }],
  ].map(([q, a]) => `Question: ${q}\n${JSON.stringify(a)}`).join('\n');
  return [
    { role: 'system', content: `Turn the question into a search of the user's own ${[mail && 'email', calendar && 'calendar'].filter(Boolean).join(' and ')}. Reply with one JSON object and nothing else.
"mail": two to four words from the question that would appear in the email. Put from: before the name of a sender. Add nothing else.
"from" and "to": first and last day as YYYY-MM-DD if the question gives a date, otherwise null.
Today is ${longDay(now)}. Days: ${days.map((d) => `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${isoDay(d)}`).join(', ')}.
Examples:
${examples}` },
    { role: 'user', content: `${before}Question: ${question.slice(0, 1_000)}` },
  ];
}

/** Keeps the parts of a suggested search that the question supports. */
function sensible(search, said) {
  const known = said.toLowerCase();
  const allowed = {
    is: /unread|unopened|starred/i, has: /attach|file|pdf|photo|document|invoice/i, filename: /attach|file|pdf|document/i,
    newer_than: /recent|last|past|this|today|week|month|new/i, older_than: /old|ago|before/i, after: /\d|since|after|month|week|year/i, before: /\d|before|until/i,
  };
  return (search.match(/-?\w+:"[^"]*"|-?\w+:\([^)]*\)|"[^"]*"|\S+/g) || []).filter((term) => {
    const m = /^-?(\w+):(.*)$/.exec(term);
    if (!m) return /[\p{L}\p{N}]/u.test(term);
    const [, op, value] = m;
    if (allowed[op]) return allowed[op].test(said);
    if (!['from', 'to', 'cc', 'subject'].includes(op)) return false;
    const names = value.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    return value.toLowerCase() === 'me' || names.some((w) => known.includes(w)); // no invented senders
  }).join(' ');
}

/**
 * @returns {{searches: string[], from: Date, to: Date}} Gmail searches to try
 * in order until one finds something, and the calendar days to read.
 */
export function readLookup(reply, { question, history = [], now = new Date() }) {
  let got = {};
  try { got = JSON.parse(/\{[\s\S]*\}/.exec(reply)?.[0] || '{}') || {}; } catch { /* use the defaults */ }
  const words = topics(question);
  const said = [question, ...history.filter((m) => m.role === 'user').slice(-3).map((m) => m.content)].join(' ');
  const suggested = typeof got.mail === 'string' ? sensible(got.mail.replace(/[\r\n{}]+/g, ' ').slice(0, 200), said).trim() : '';
  const searches = words.length || suggested
    ? [...new Set([suggested, words.join(' '), words.length > 1 ? `{${words.join(' ')}} newer_than:1y` : ''].filter(Boolean))] : [INBOX];

  const day = (v) => { // local midnight, and only for a real date
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v || '');
    const d = m && new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d && isoDay(d) === v ? d : null;
  };
  let range = daysIn(question, now);
  if (!range && hasDate(question)) {
    const from = day(got.from) || day(got.to), to = day(got.to) || from;
    if (from) range = from <= to ? [from, to] : [to, from];
  }
  let [from, to] = range || [shift(now, -7), shift(now, 30)];
  to = shift(to, 1); // through the end of the last day
  if (to - from > 93 * DAY) to = shift(from, 93);
  return { searches, from, to };
}
