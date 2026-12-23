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
import { listAll as listConnectors } from '../lib/connectors/registry.js';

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
  renderConnectors();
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
      <span class="badge ${cfg.enabled ? 'ok' : ''}">${cfg.enabled ? 'enabled' : 'off'}</span>`;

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
    load.textContent = 'Test and load available models';
    load.addEventListener('click', async () => {
      load.disabled = true;
      load.textContent = 'Checking…';
      try {
        const names = await PROVIDERS[id].listModels({
          ...cfg,
          apiKey: body.querySelector('.p-key')?.value.trim() || cfg.apiKey,
          endpoint: body.querySelector('.p-endpoint')?.value.trim() || cfg.endpoint,
        });
        body.querySelector('datalist').replaceChildren(...names.map((n) => new Option(n, n)));
        const current = body.querySelector('.p-model').value;
        load.textContent = names.includes(current)
          ? `Connected. ${current} is available`
          : `Connected, but ${current} isn't in your list. Pick one above`;
      } catch (e) {
        load.textContent = e.message;
      }
      load.disabled = false;
    });
    body.appendChild(load);

    box.appendChild(head);
    box.appendChild(body);
    root.appendChild(box);

    head.querySelector('.p-enabled').addEventListener('change', (e) => {
      box.classList.toggle('open', e.target.checked);
      head.querySelector('.badge').textContent = e.target.checked ? 'enabled' : 'off';
      head.querySelector('.badge').classList.toggle('ok', e.target.checked);
    });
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

function renderConnectors() {
  const ul = $('connectorList');
  ul.innerHTML = '';
  for (const c of listConnectors()) {
    const li = document.createElement('li');
    const live = c.status === 'implemented';
    li.innerHTML = `<span>${escapeHtml(c.label)} <span class="note">(${c.category})</span></span>
      <span class="badge ${live ? 'ok' : ''}">${live ? 'connected' : 'planned'}</span>`;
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
    s.textContent = 'Saved ✓';
    setTimeout(() => (s.textContent = ''), 1800);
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
