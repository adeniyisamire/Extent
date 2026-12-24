// options.js: settings. The one page that reads and writes API keys.
// Every change is saved as it is made.
import { getSettings, saveSettings, getProjects, exportAll, KEYS } from '../common/storage.js';
import { PROVIDERS } from '../lib/providers/registry.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const HIDDEN = 'extent.dockHiddenHosts';
let settings;

let savedTimer;
async function save() {
  await saveSettings(settings);
  $('saved').textContent = 'Saved';
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { $('saved').textContent = ''; }, 1_800);
}
const isReady = (id) => settings.providers[id].enabled && (!PROVIDERS[id].meta.needsKey || settings.providers[id].apiKey);

function provider(id) {
  const { meta, listModels } = PROVIDERS[id];
  const cfg = settings.providers[id];
  const state = el('small');
  const toggle = el('input', { type: 'checkbox', className: 'switch', checked: cfg.enabled });
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-label', meta.label);
  const setup = el('div', { className: 'setup' });
  const result = el('p', { className: 'result' });
  result.setAttribute('role', 'status');
  const refresh = () => {
    setup.hidden = !cfg.enabled;
    const ok = isReady(id);
    state.className = ok ? 'good' : '';
    state.textContent = !cfg.enabled ? 'Off' : ok ? `On, using ${cfg.model}` : 'Needs a key';
    fillActive();
  };

  const names = el('datalist', { id: `models-${id}` }, ...cfg.models.map((m) => new Option(m, m)));
  const model = el('input', { className: 'field', value: cfg.model, spellcheck: false });
  model.setAttribute('list', names.id);
  model.addEventListener('change', async () => {
    cfg.model = model.value.trim() || cfg.models[0];
    model.value = cfg.model;
    await save();
    refresh();
  });

  let secret;
  if (meta.needsKey) {
    secret = el('input', { type: 'password', className: 'field', autocomplete: 'off', placeholder: cfg.apiKey ? 'Saved. Paste a new key to replace it' : 'Paste your key' });
    secret.addEventListener('change', async () => {
      if (!secret.value.trim()) return;
      cfg.apiKey = secret.value.trim();
      secret.value = '';
      secret.placeholder = 'Saved. Paste a new key to replace it';
      forget.hidden = false;
      await save();
      refresh();
      test();
    });
    setup.append(el('label', {}, 'API key', secret));
  } else {
    secret = el('input', { className: 'field', value: cfg.endpoint, spellcheck: false });
    secret.addEventListener('change', async () => {
      const url = URL.canParse(secret.value.trim()) && new URL(secret.value.trim());
      if (!url || !/^https?:$/.test(url.protocol)) return show('Enter an address such as http://localhost:11434', true);
      cfg.endpoint = secret.value.trim();
      await save();
      test();
    });
    setup.append(el('label', {}, 'Address', secret));
  }
  const show = (text, bad = false) => { result.textContent = text; result.classList.toggle('bad', bad); };
  const check = el('button', { className: 'btn', textContent: 'Test connection' });
  async function test() {
    check.disabled = true;
    show('Checking…');
    try {
      const list = await listModels(cfg);
      names.replaceChildren(...list.map((m) => new Option(m, m)));
      const installed = (m) => m === cfg.model || m === `${cfg.model}:latest`;
      if (!meta.needsKey && list.length && !list.some(installed)) { // use a model this computer has
        cfg.model = model.value = list[0];
        await save();
        refresh();
      }
      const has = list.some(installed);
      if (has) show(`Connected. ${cfg.model} is available.`);
      else show(list.length ? `Connected, but ${cfg.model} isn't available. Choose one from the Model list.` : `Connected, but there are no models. Run: ollama pull ${cfg.model}`, true);
    } catch (e) { show(e.message, true); }
    check.disabled = false;
  }
  check.addEventListener('click', test);
  const foot = el('div', { className: 'foot' }, check);
  const forget = el('button', { className: 'btn quiet', textContent: 'Remove key', hidden: !cfg.apiKey });
  forget.addEventListener('click', async () => {
    cfg.apiKey = '';
    forget.hidden = true;
    secret.placeholder = 'Paste your key';
    show('');
    await save();
    refresh();
  });
  if (meta.needsKey) foot.append(forget, el('a', { href: meta.keyUrl, target: '_blank', rel: 'noopener noreferrer', textContent: 'Get a key' }));
  setup.append(el('label', {}, 'Model', model, names), foot, result);

  toggle.addEventListener('change', async () => {
    cfg.enabled = toggle.checked;
    if (cfg.enabled && !isReady(settings.activeProvider)) settings.activeProvider = id;
    await save();
    refresh();
    if (cfg.enabled) secret.focus();
  });
  queueMicrotask(refresh);
  return el('div', { className: 'provider' }, el('label', { className: 'line' }, el('span', {}, el('b', {}, meta.label), state), toggle), setup);
}

function fillActive() {
  const on = Object.keys(PROVIDERS).filter((id) => settings.providers[id].enabled);
  $('activeProvider').replaceChildren(...on.map((id) => new Option(PROVIDERS[id].meta.label, id)));
  if (on.length && !on.includes(settings.activeProvider)) { settings.activeProvider = on[0]; saveSettings(settings); }
  $('activeProvider').value = settings.activeProvider;
  // Only useful with a choice to make.
  for (const id of ['activeProvider', 'fallback']) $(id).closest('.line').hidden = on.length < 2;
}

// ---- Google ----------------------------------------------------------------
const tell = (message) => chrome.runtime.sendMessage(message).catch((e) => ({ ok: false, error: e.message }));
function googleNote(text, bad = false) { $('googleNote').textContent = text; $('googleNote').classList.toggle('bad', bad); }
async function showGoogle() {
  const { google, redirect } = await tell({ type: 'GOOGLE_STATE' });
  $('googleSetup').hidden = Boolean(google.clientId);
  $('googleOn').hidden = !google.clientId;
  $('redirect').textContent = redirect;
  for (const id of ['mail', 'calendar']) {
    $(`${id}State`).textContent = google[id] ? `Connected${google.account ? ` as ${google.account}` : ''}, read-only` : 'Not connected';
    $(`${id}State`).className = google[id] ? 'good' : '';
    $(`${id}Btn`).textContent = google[id] ? 'Disconnect' : 'Connect';
    $(`${id}Btn`).dataset.on = google[id] ? '1' : '';
  }
}
function bindGoogle() {
  $('copyRedirect').addEventListener('click', async () => {
    await navigator.clipboard.writeText($('redirect').textContent);
    googleNote('Address copied.');
  });
  $('clientId').addEventListener('change', async (e) => {
    if (!e.target.value.trim()) return;
    const r = await tell({ type: 'GOOGLE_CLIENT', clientId: e.target.value });
    googleNote(r.ok ? 'Saved. Now press Connect. Google will warn that the app is not verified; that is your own project, so choose Continue.' : r.error, !r.ok);
    if (r.ok) e.target.value = '';
    showGoogle();
  });
  for (const id of ['mail', 'calendar']) {
    $(`${id}Btn`).addEventListener('click', async (e) => {
      const off = e.target.dataset.on;
      e.target.disabled = true;
      googleNote(off ? '' : 'Finish signing in in the Google window.');
      const r = await tell({ type: off ? 'GOOGLE_DISCONNECT' : 'GOOGLE_CONNECT', service: id });
      e.target.disabled = false;
      googleNote(!r.ok ? r.error : off ? 'Disconnected.' : `Connected. Turn on ${id === 'mail' ? 'Mail' : 'Calendar'} under the message box to use it.`, !r.ok);
      showGoogle();
    });
  }
  $('googleReset').addEventListener('click', async () => {
    if (!confirm('Disconnect Google and enter a different client ID?')) return;
    for (const id of ['mail', 'calendar']) await tell({ type: 'GOOGLE_DISCONNECT', service: id });
    await tell({ type: 'GOOGLE_CLIENT', clientId: '' });
    googleNote('');
    showGoogle();
  });
}

async function counts() {
  const all = await chrome.storage.local.get(null);
  const n = (await getProjects()).length;
  const messages = Object.entries(all).filter(([k]) => k.startsWith(KEYS.CONVO_PREFIX)).reduce((t, [, v]) => t + v.length, 0);
  $('counts').textContent = `${n} ${n === 1 ? 'project' : 'projects'}, ${messages} ${messages === 1 ? 'message' : 'messages'}`;
  const hosts = all[HIDDEN] || [];
  $('hiddenLine').hidden = !hosts.length;
  $('hiddenText').textContent = `Buttons hidden on ${new Intl.ListFormat('en').format(hosts)}`;
}
function note(text, bad = false) { $('dataNote').textContent = text; $('dataNote').classList.toggle('bad', bad); }

async function load() {
  settings = await getSettings();
  const theme = () => { document.documentElement.dataset.theme = settings.theme; };
  theme();
  $('providers').replaceChildren(...Object.keys(PROVIDERS).map(provider));
  $('theme').value = settings.theme;
  $('theme').addEventListener('change', (e) => { settings.theme = e.target.value; theme(); save(); });
  $('activeProvider').addEventListener('change', (e) => { settings.activeProvider = e.target.value; save(); });
  const styleLine = () => { $('styleLine').hidden = !settings.showDock; };
  $('dockStyle').value = settings.dockStyle;
  $('dockStyle').addEventListener('change', (e) => { settings.dockStyle = e.target.value; save(); });
  $('showDock').addEventListener('change', () => queueMicrotask(styleLine));
  styleLine();
  for (const id of ['fallback', 'showDock', 'showSelectionBar']) {
    $(id).checked = settings[id];
    $(id).addEventListener('change', (e) => { settings[id] = e.target.checked; save(); });
  }
  $('unhide').addEventListener('click', () => chrome.storage.local.remove(HIDDEN));
  $('export').addEventListener('click', async () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await exportAll(), null, 2)], { type: 'application/json' }));
    el('a', { href: url, download: `extent-backup-${new Date().toLocaleDateString('sv')}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  $('import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let backup;
    try { backup = JSON.parse(await file.text()); } catch { return note("That file isn't an Extent backup.", true); }
    const r = await chrome.runtime.sendMessage({ type: 'RESTORE', backup });
    note(r.ok ? `Restored ${r.projects} ${r.projects === 1 ? 'project' : 'projects'} and ${r.chats} ${r.chats === 1 ? 'chat' : 'chats'}.` : r.error, !r.ok);
  });
  $('erase').addEventListener('click', async (e) => {
    if (!confirm('Erase every project, chat, setting and key from this computer? This can\'t be undone.')) return;
    e.target.disabled = true;
    await chrome.storage.local.clear();
    location.reload();
  });
  bindGoogle();
  await Promise.all([counts(), showGoogle()]);
  chrome.storage.local.onChanged.addListener(counts);
}
load();
