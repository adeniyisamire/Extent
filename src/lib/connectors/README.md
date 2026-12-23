# Connector architecture

External-platform integrations (Gmail, Outlook, Drive, GitHub, …) plug in here.

## Why none ship "working" in v0.1

Every OAuth connector needs a client registered **under your own account** with
the provider:

- an OAuth client ID / secret,
- a configured consent screen,
- a redirect URI set to the extension's `chrome.identity` redirect
  (`https://<extension-id>.chromiumapp.org/`),
- the right API scopes.

Only the account owner can create those. Shipping a connector with a hardcoded,
pre-approved client that "just works" for everyone is neither possible nor safe,
so this release ships the **architecture and the method**, not stubs pretending
to be live. This matches the project spec's rule: *do not claim an integration
works until it has been tested with a functioning connection.*

## How to add one

1. Create `gmail.js` (etc.) exporting a connector via `defineConnector()` from
   `base.js`. Implement `verify`, `search`, and `recent`.
2. Use `chrome.identity.launchWebAuthFlow` for the OAuth dance (add the
   `"identity"` permission to `manifest.json`). PKCE preferred.
3. Store the resulting token in `chrome.storage.local` under a
   `extent.token.<id>` key. **Never** put tokens in page-accessible storage.
4. `register()` the connector in `registry.js`.
5. Each result must include `{ id, title, snippet, url, ts }` so the assistant
   can show the source and mark data as live vs stored (spec §3).

## Recommended first two

The spec prioritizes **Gmail** and **Outlook**. Both are well-documented OAuth2
+ REST APIs:

- Gmail: `https://www.googleapis.com/auth/gmail.readonly`, messages.list /
  messages.get.
- Outlook / Microsoft Graph: `Mail.Read`, `/me/messages`.
