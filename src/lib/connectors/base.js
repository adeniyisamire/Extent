// Connector interface — the contract every external-platform integration
// (Gmail, Outlook, Drive, GitHub, ...) implements.
//
// IMPORTANT (honesty): no concrete connector is wired up in v0.1. Each one
// requires an OAuth client registered under YOUR account with the provider
// (client id, consent screen, redirect URI = chrome.identity redirect). That
// setup can only be done by the account owner, so this release ships the
// architecture and a worked example, not fake "working" integrations.
//
// A connector is a plain object matching this shape:
//
// {
//   id: 'gmail',
//   label: 'Gmail',
//   category: 'communication',
//   // OAuth config the user fills in via Settings (or you hardcode a client id):
//   auth: {
//     kind: 'oauth2',
//     authUrl, tokenUrl, scopes: [...], clientId, usesPKCE: true
//   },
//   // Called after a successful token grant to verify the connection:
//   async verify(token) -> { ok:boolean, account?:string }
//   // Capabilities the assistant can call:
//   async search(token, query) -> [{ id, title, snippet, url, ts }]
//   async recent(token, opts)  -> [{ id, title, snippet, url, ts }]
// }
//
// Results MUST carry a source url and timestamp so the UI can show provenance
// and distinguish live data from stored data (spec §3).

export function defineConnector(def) {
  const required = ['id', 'label', 'category'];
  for (const k of required) {
    if (!def[k]) throw new Error(`Connector missing required field: ${k}`);
  }
  return {
    verify: async () => ({ ok: false, account: null }),
    search: async () => [],
    recent: async () => [],
    ...def,
  };
}
