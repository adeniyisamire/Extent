# Security & privacy model

## API keys

- Stored unencrypted in `chrome.storage.local` on your computer. The worker locks that
  storage to trusted contexts, so web pages and content scripts can't read it.
- The service worker makes all AI calls. The settings page also reads keys, to edit
  them and to load a provider's model list. The sidebar gets a redacted copy.
- Exports leave the keys out.

## Page access

- Page text is read when you send a message with *Read page text* ticked, and when you
  tick it (to show the page title). A screenshot is taken when you send with *See my
  screen* ticked. The green circle ticks both and sends.
- Buttons on the page ignore clicks made by scripts, so a website can't press them.
- Page text is marked as untrusted in the prompt. That lowers the risk of a page
  misleading the AI but doesn't remove it.
- Known exam pages are refused by the service worker.

## Network

- Requests go only to the AI providers you enable. No analytics.

## When you add OAuth connectors

- Use `chrome.identity.launchWebAuthFlow` with PKCE.
- Store tokens under `extent.token.<id>` in `chrome.storage.local`, never in page
  storage.
- Request the narrowest scopes that work (e.g. `gmail.readonly`, not full access).
- Surface the source URL and timestamp of any fetched item so the user can tell
  live data from stored data.
