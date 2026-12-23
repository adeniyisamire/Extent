// Connector registry. Concrete connectors register here once implemented.
// The list below is the ROADMAP (spec §3) with their wiring status, so the
// UI can show "available vs not yet connected" honestly instead of pretending.

export const PLANNED_CONNECTORS = [
  { id: 'gmail',    label: 'Gmail',             category: 'communication', status: 'planned' },
  { id: 'outlook',  label: 'Microsoft Outlook', category: 'communication', status: 'planned' },
  { id: 'teams',    label: 'Microsoft Teams',   category: 'communication', status: 'planned' },
  { id: 'slack',    label: 'Slack',             category: 'communication', status: 'planned' },
  { id: 'gdrive',   label: 'Google Drive',      category: 'productivity',  status: 'planned' },
  { id: 'gdocs',    label: 'Google Docs',       category: 'productivity',  status: 'planned' },
  { id: 'gcal',     label: 'Google Calendar',   category: 'productivity',  status: 'planned' },
  { id: 'onedrive', label: 'Microsoft OneDrive',category: 'productivity',  status: 'planned' },
  { id: 'github',   label: 'GitHub',            category: 'development',   status: 'planned' },
  { id: 'gitlab',   label: 'GitLab',            category: 'development',   status: 'planned' },
];

// Live registry of IMPLEMENTED connectors. Empty in v0.1 by design.
const registered = new Map();

export function register(connector) {
  registered.set(connector.id, connector);
}

export function getConnector(id) {
  return registered.get(id) || null;
}

export function listImplemented() {
  return [...registered.values()];
}

export function listAll() {
  return PLANNED_CONNECTORS.map((p) => ({
    ...p,
    status: registered.has(p.id) ? 'implemented' : p.status,
  }));
}
