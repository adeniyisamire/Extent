// options.js — full settings editor. This page legitimately reads and writes
// API keys (that's its job). The browsing pages never see this context.

import {
  getSettings,
  saveSettings,
  getProjects,
  saveProjects,
  newProject,
  getActiveProjectId,
  setActiveProjectId,
  exportAll,
} from '../common/storage.js';
import { PROVIDERS, listProviders } from '../lib/providers/registry.js';

const $ = (id) => document.getElementById(id);
let settings = null;
let projects = [];
const metaById = Object.fromEntries(listProviders().map((m) => [m.id, m]));

async function load() {
  settings = await getSettings();
  projects = await getProjects();
  $('theme').value = settings.theme;
  document.body.setAttribute('data-theme', settings.theme);
  $('showDock').checked = settings.showDock;
  $('showSelectionBar').checked = settings.showSelectionBar;
  buildActiveProvider();
  buildProviders();
  renderProjects();
  bind();
}

function buildActiveProvider() {
  const sel = $('activeProvider');
  sel.innerHTML = '';
  for (const id of Object.keys(settings.providers)) {
    const o = document.createElement('option');
    o.value = id;
    o.textContent = metaById[id]?.label || id;
    sel.appendChild(o);
  }
  sel.value = settings.activeProvider;
}

function buildProviders() {
  const root = $('providers');
  root.innerHTML = '';
  for (const id of Object.keys(settings.providers)) {
    const cfg = settings.providers[id];
    const meta = metaById[id] || { label: id, needsKey: true };
    const box = document.createElement('div');
    box.className = 'provider' + (cfg.enabled ? ' open' : '');
    box.dataset.id = id;

    const head = document.createElement('div');
    head.className = 'provider-head';
    head.innerHTML = `
      <label>
        <input type="checkbox" class="p-enabled" ${cfg.enabled ? 'checked' : ''} />
        ${meta.label}
      </label>
      <span class="badge"></span>`;

    const body = document.createElement('div');
    body.className = 'provider-body';

    if (meta.needsKey) {
      body.appendChild(
        field('API key', `<input type="password" class="p-key" placeholder="${cfg.apiKey ? '•••••• (saved)' : 'paste key'}" />`)
      );
    } else {
      body.appendChild(
        field('Endpoint', `<input type="text" class="p-endpoint" value="${escapeAttr(cfg.endpoint || '')}" />`)
      );
    }
    const models = (cfg.models || []).map((m) => `<option value="${escapeAttr(m)}">`).join('');
    body.appendChild(
      field(
        'Model',
        `<input type="text" class="p-model" list="models-${id}" value="${escapeAttr(cfg.model || '')}" />
         <datalist id="models-${id}">${models}</datalist>`
      )
    );

    const load = document.createElement('button');
    load.className = 'btn';
    load.textContent = 'Test and save';
    const result = document.createElement('p');
    result.className = 'test-result';
    result.setAttribute('role', 'status');
    const say = (msg, bad) => { result.textContent = msg; result.classList.toggle('bad', Boolean(bad)); };
    load.addEventListener('click', async () => {
      const key = body.querySelector('.p-key')?.value.trim() || cfg.apiKey;
      if (meta.needsKey && !key) {
        body.querySelector('.p-key').focus();
        return say(`Paste your ${meta.label} key first. No key? Turn this one off.`, true);
      }
      load.disabled = true;
      say('Checking…');
      try {
        const names = await PROVIDERS[id].listModels({ ...cfg, apiKey: key, endpoint: body.querySelector('.p-endpoint')?.value.trim() || cfg.endpoint });
        body.querySelector('datalist').replaceChildren(...names.map((n) => new Option(n, n)));
        const model = body.querySelector('.p-model');
        if (!names.length) {
          say(id === 'ollama' ? 'Ollama is running but has no models. In Command Prompt run: ollama pull gemma3:4b' : 'Connected, but this account has no models.', true);
        } else {
          const full = names.find((n) => n === model.value.trim() || n === `${model.value.trim()}:latest`);
          if (!full && id === 'ollama') model.value = names[0];
          collect();
          // If the first choice can't work yet, use the one that was just tested.
          const first = settings.providers[settings.activeProvider];
          if (!first.enabled || (metaById[settings.activeProvider].needsKey && !first.apiKey)) $('activeProvider').value = id;
          collect();
          await saveSettings(settings);
          paint();
          if (full || id === 'ollama') say(`Connected and saved. Using ${model.value}.`);
          else say(`Connected and saved, but ${model.value} isn't on your account. Choose another in the Model box.`, true);
        }
      } catch (e) {
        say(e.message, true);
      }
      load.disabled = false;
    });
    body.append(load, result);

    box.appendChild(head);
    box.appendChild(body);
    root.appendChild(box);

    const paint = () => {
      const isOn = head.querySelector('.p-enabled').checked;
      const noKey = isOn && meta.needsKey && !cfg.apiKey;
      box.classList.toggle('open', isOn);
      const badge = head.querySelector('.badge');
      badge.textContent = noKey ? 'needs a key' : isOn ? 'on' : 'off';
      badge.className = 'badge' + (noKey ? ' warn' : isOn ? ' ok' : '');
    };
    head.querySelector('.p-enabled').addEventListener('change', paint);
    paint();
  }
}

function field(label, innerHTML) {
  const d = document.createElement('div');
  d.className = 'sub-field';
  d.innerHTML = `<span>${label}</span><span>${innerHTML}</span>`;
  return d;
}

function renderProjects() {
  const ul = $('projectList');
  ul.innerHTML = '';
  if (projects.length === 0) {
    ul.innerHTML = '<li><span class="note">No projects yet.</span></li>';
    return;
  }
  for (const p of projects) {
    const li = document.createElement('li');
    li.innerHTML = `<span>${escapeHtml(p.name)}${p.archived ? ' <span class="badge">archived</span>' : ''}</span>`;
    const actions = document.createElement('span');
    const del = document.createElement('button');
    del.className = 'link';
    del.textContent = 'delete';
    del.addEventListener('click', async () => {
      if (!confirm(`Delete project “${p.name}” and its conversation?`)) return;
      projects = projects.filter((x) => x.id !== p.id);
      await saveProjects(projects);
      await chrome.storage.local.remove('extent.convo.' + p.id);
      if ((await getActiveProjectId()) === p.id) await setActiveProjectId(null);
      renderProjects();
    });
    actions.appendChild(del);
    li.appendChild(actions);
    ul.appendChild(li);
  }
}

function collect() {
  settings.theme = $('theme').value;
  settings.showDock = $('showDock').checked;
  settings.showSelectionBar = $('showSelectionBar').checked;
  settings.activeProvider = $('activeProvider').value;
  // fallback order = active first, then the rest in their existing order
  const ids = Object.keys(settings.providers);
  settings.fallbackOrder = [settings.activeProvider, ...ids.filter((i) => i !== settings.activeProvider)];

  for (const box of document.querySelectorAll('.provider')) {
    const id = box.dataset.id;
    const cfg = settings.providers[id];
    cfg.enabled = box.querySelector('.p-enabled').checked;
    const keyInput = box.querySelector('.p-key');
    if (keyInput && keyInput.value.trim()) cfg.apiKey = keyInput.value.trim();
    const endpoint = box.querySelector('.p-endpoint');
    if (endpoint) cfg.endpoint = endpoint.value.trim();
    const model = box.querySelector('.p-model');
    if (model && model.value.trim()) cfg.model = model.value.trim();
  }
}

function bind() {
  $('theme').addEventListener('change', (e) => document.body.setAttribute('data-theme', e.target.value));

  $('saveBtn').addEventListener('click', async () => {
    collect();
    await saveSettings(settings);
    const s = $('saveStatus');
    const missing = Object.entries(settings.providers).filter(([id, c]) => c.enabled && metaById[id].needsKey && !c.apiKey);
    s.textContent = missing.length ? `Saved. Still needs a key: ${missing.map(([id]) => metaById[id].label).join(', ')}` : 'Saved';
    setTimeout(() => (s.textContent = ''), 5000);
    buildProviders(); // refresh key placeholders
  });

  $('unhideBtn').addEventListener('click', async () => {
    await chrome.storage.local.remove('extent.dockHiddenHosts');
    $('unhideBtn').textContent = 'Icons are back';
  });

  $('addProject').addEventListener('click', async () => {
    const name = $('newProjectName').value.trim();
    if (!name) return;
    projects.push(newProject(name));
    await saveProjects(projects);
    $('newProjectName').value = '';
    renderProjects();
  });

  $('exportBtn').addEventListener('click', async () => {
    const data = await exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'extent-export.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  $('clearBtn').addEventListener('click', async () => {
    if (!confirm('This erases all projects, conversations, and settings. Continue?')) return;
    await chrome.storage.local.clear();
    location.reload();
  });
}

// ---- tiny escapers --------------------------------------------------------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeAttr(s) {
  return escapeHtml(s);
}

load();
