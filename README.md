# Extent: AI Assistant for Chrome

A persistent, context-aware AI assistant that lives in your browser: a floating
sidebar, project memory, page-context awareness, and a pluggable multi-provider
backend (OpenAI, Anthropic, Google Gemini, or a local Ollama model).

> **v0.3.** Everything under *Working now* is covered by an automated test that
> loads the extension in Chromium with a mock AI. It has not been tested against
> the live OpenAI, Anthropic or Gemini services, or in Edge.

Extent switches itself off on known exam and quiz-attempt pages
(`src/common/exam-guard.js`). It does not try to get around LockDown Browser,
proctoring software or managed-device rules.

## Working now

- **Three circles on every page**: yellow writes, green reads your screen, blue opens the
  chat. Hover for a small × that hides them on that site, or turn them off in Settings.
- **Read my screen**: sends the page text and a screenshot of the visible tab, and
  answers. Needs a model that can see images.
- **Writing tools**: select text for Explain, Rewrite, Shorten or Fix, then Replace
  or Copy. The yellow circle writes from a description and inserts it at your cursor.
- **Sidebar chat** (toolbar icon or **Alt+Shift+A**) with a separate conversation,
  goal and notes for each project. Answers appear word by word and can be stopped.
- **Four AI providers** with automatic fallback: OpenAI, Anthropic, Gemini, Ollama.

## Not done yet

- Gmail, Instagram, Outlook, Drive, calendars, GitHub and the other accounts.
- Background tasks, daily summaries and reminders.
- Sync between devices, Firefox.
- Text boxes inside embedded frames, and canvas editors such as Google Docs:
  use Copy there instead of Replace.

---

## Install (unpacked, for development)

1. Clone this repo.
2. Open `chrome://extensions` (or `edge://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the repo folder (the one with
   `manifest.json`).
5. The settings page opens on first install — enable a provider and paste a key
   (or enable Ollama for a local, keyless model).
6. Press **Alt+Shift+A** on any normal web page to open the sidebar.

No build step. To run the tests: `npm install && npx playwright install chromium && npm test`.

---

## Architecture

```
manifest.json
src/
  background/service-worker.js   # only context that reads keys + calls providers
  content/content-script.js      # injects the sidebar iframe; extracts page text
  sidebar/                       # the chat UI (isolated extension page in an iframe)
  options/                       # full settings editor
  common/storage.js              # chrome.storage schema + helpers
  lib/
    providers/                   # openai | anthropic | gemini | ollama + registry
    memory/context-builder.js    # turns project + page into the system prompt
    connectors/                  # external-integration interface + roadmap
```

See `src/lib/connectors/README.md` for the integration contract and
`docs/SECURITY.md` for the key/permission model.

---

## Integrations — why none are "live" in v0.1

Every OAuth connector needs a client registered **under your own provider account**
(client ID, consent screen, redirect URI, scopes). Only you can create those, so
shipping pre-wired connectors that "just work" for everyone isn't possible or safe.
This release ships the connector interface, a registry with honest status, and a
step-by-step guide to implement Gmail/Outlook first. Nothing is labeled "connected"
until it genuinely is — matching the project rule *don't claim an integration works
until it's been tested with a functioning connection.*

---

## Permissions & privacy

- `<all_urls>`, `scripting`, `activeTab`: show the icons on any site, and read or
  screenshot a page when you ask. Nothing is read in the background.
- `storage`: projects, chats, settings and keys, on this computer only.
- What you ask, plus any page text or screenshot you attach, goes to the AI provider
  that answers. With fallback on, that can be any provider you enabled.

## License

MIT — see `LICENSE`.
