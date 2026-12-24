// Turns an answer's Markdown into DOM nodes. Everything goes through
// textContent, never innerHTML, so an answer can't inject markup. Images are
// not loaded: an address inside one could carry your data to a stranger.
const el = (tag, ...kids) => { const n = document.createElement(tag); n.append(...kids); return n; };

const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*([\s\S]+?)\*\*|(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])|~~([\s\S]+?)~~|!?\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)[^)]*\)|(https?:\/\/[^\s<>()\[\]"'`]*[^\s<>()\[\]"'`.,;:!?])/;

function link(href, text) {
  const a = el('a', text || href);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.title = href; // the real destination, whatever the text says
  return a;
}
export function inline(src) {
  const out = document.createDocumentFragment();
  for (let m; (m = INLINE.exec(src)); src = src.slice(m.index + m[0].length)) {
    out.append(src.slice(0, m.index));
    if (m[2] != null) out.append(el('code', m[2].trim() || m[2]));
    else if (m[3] != null) out.append(el('strong', inline(m[3])));
    else if (m[4] != null) out.append(el('em', inline(m[4])));
    else if (m[5] != null) out.append(el('s', inline(m[5])));
    else if (m[7]) out.append(link(m[7], m[6]));
    else out.append(link(m[8]));
  }
  out.append(src);
  return out;
}

const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const cells = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
const isRule = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l) && l.includes('|');

function list(rows) {
  const base = rows[0].indent;
  const ordered = /\d/.test(rows[0].mark);
  const node = el(ordered ? 'ol' : 'ul');
  if (ordered && parseInt(rows[0].mark, 10) !== 1) node.start = parseInt(rows[0].mark, 10);
  for (let i = 0; i < rows.length;) {
    const li = el('li', inline(rows[i].text));
    let j = i + 1;
    while (j < rows.length && rows[j].indent > base) j++;
    if (j > i + 1) li.append(list(rows.slice(i + 1, j)));
    node.append(li);
    i = j;
  }
  return node;
}

export function markdown(src) {
  const out = document.createDocumentFragment();
  const L = src.replace(/\r/g, '').split('\n');
  for (let i = 0; i < L.length;) {
    const line = L[i];
    let m;
    if (!line.trim()) { i++; continue; }
    if ((m = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(line))) {
      const body = [];
      for (i++; i < L.length && !L[i].trim().startsWith(m[1]); i++) body.push(L[i]);
      i++;
      const pre = el('pre', el('code', body.join('\n')));
      pre.tabIndex = 0;
      out.append(pre);
    } else if ((m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line))) {
      out.append(el(m[1].length < 3 ? 'h3' : 'h4', inline(m[2])));
      i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.append(el('hr'));
      i++;
    } else if (/^\s*>/.test(line)) {
      const body = [];
      for (; i < L.length && /^\s*>/.test(L[i]); i++) body.push(L[i].replace(/^\s*>\s?/, ''));
      out.append(el('blockquote', markdown(body.join('\n'))));
    } else if (line.includes('|') && i + 1 < L.length && isRule(L[i + 1])) {
      const head = cells(line);
      const body = el('tbody');
      for (i += 2; i < L.length && L[i].includes('|'); i++) {
        const row = cells(L[i]);
        body.append(el('tr', ...head.map((_, n) => el('td', inline(row[n] || '')))));
      }
      const box = el('div', el('table', el('thead', el('tr', ...head.map((h) => el('th', inline(h))))), body));
      box.className = 'table';
      box.tabIndex = 0;
      out.append(box);
    } else if (ITEM.test(line)) {
      const rows = [];
      for (; i < L.length; i++) {
        const it = ITEM.exec(L[i]);
        if (it) rows.push({ indent: it[1].replace(/\t/g, '    ').length, mark: it[2], text: it[3] });
        else if (L[i].trim() && /^\s{2,}/.test(L[i])) rows.at(-1).text += `\n${L[i].trim()}`;
        else if (!L[i].trim() && ITEM.test(L[i + 1] || '')) continue;
        else break;
      }
      out.append(list(rows));
    } else {
      const body = [line];
      for (i++; i < L.length && L[i].trim() && !/^\s*(#{1,6}\s|>|`{3}|~{3})/.test(L[i]) && !ITEM.test(L[i]) && !isRule(L[i + 1] || ''); i++) body.push(L[i]);
      out.append(el('p', inline(body.join('\n'))));
    }
  }
  return out;
}
