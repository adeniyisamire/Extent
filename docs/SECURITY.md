# Security & privacy model

## API keys

- Stored in `chrome.storage.local`. Web pages **cannot** read this area — only
  extension contexts can. Keys therefore never exist in the DOM of any site you
  visit.
- The **background service worker is the only context that reads keys** and the
  only one that makes provider API calls. The sidebar UI asks the worker for a
  key-redacted copy of settings (`GET_SETTINGS_PUBLIC`); it never receives raw
  keys.
- The content script that runs inside web pages reads page text for context but
  has no access to keys or settings.
- `exportAll()` redacts every key before producing the JSON download.

## Page access

- The sidebar is injected only when you toggle it (Alt+Shift+A or the toolbar
  icon). Page text is extracted only when you tick *Use this page as context* or
  send a message with it enabled — never silently in the background.
- On pages where content scripts are forbidden (`chrome://`, the Web/Edge add-on
  stores, the PDF viewer, LockDown Browser, and other protected/managed
  environments) the sidebar simply does not open. Extent makes **no attempt** to
  bypass these restrictions.

## Network

- The only outbound requests are to the AI provider endpoint you configured
  (OpenAI, Anthropic, Gemini) or your local Ollama server. No telemetry, no
  analytics, no third-party calls.

## When you add OAuth connectors

- Use `chrome.identity.launchWebAuthFlow` with PKCE.
- Store tokens under `extent.token.<id>` in `chrome.storage.local`, never in page
  storage.
- Request the narrowest scopes that work (e.g. `gmail.readonly`, not full access).
- Surface the source URL and timestamp of any fetched item so the user can tell
  live data from stored data.
