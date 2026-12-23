# Extent — AI Assistant (Chrome / Edge, Manifest V3)

A persistent, context-aware AI assistant that lives in your browser: a floating
sidebar, project memory, page-context awareness, and a pluggable multi-provider
backend (OpenAI, Anthropic, Google Gemini, or a local Ollama model).

> **Scope honesty.** This is **v0.1 — a working foundation**, not the finished
> six-phase product. What's listed under *Working now* actually runs. External
> account integrations (Gmail, Outlook, Drive, GitHub, …) ship as a documented
> **architecture**, not as fake "working" connectors — see *Integrations* below
> for why, and how to add them.

Extent **respects** LockDown Browser, exam-security software, and managed-device
restrictions. It does not run on pages where extensions are blocked, and it makes
no attempt to circumvent any of them.

---

## Working now

- **Floating sidebar** injected on demand (shadow-DOM isolated so page CSS can't
  break it), toggled by the toolbar icon or **Alt+Shift+A**.
- **Multi-provider backend** with automatic fallback: OpenAI, Anthropic, Gemini,
  Ollama. Add another provider by dropping one file in `src/lib/providers/`.
- **Project memory**: create projects, each with its own goal, notes, and a
  persistent conversation. The active project's goal/notes are injected into every
  request so you don't re-explain context.
- **Page-context awareness**: tick *Use this page as context* and Extent reads the
  current page (and your selection) to answer about it.
- **Settings page**: configure providers/keys/models, theme (light/dark/system),
  manage projects, export data, clear everything.
- **Key safety**: keys live in `chrome.storage.local` (unreadable by web pages).
  Only the background service worker reads them to call APIs; the sidebar receives
  a key-redacted copy of settings.

## Not done yet (honest roadmap)

- Live external-account connectors (architecture only — see *Integrations*).
- Token streaming (responses arrive whole, not word-by-word).
- Proactive suggestions, daily summaries, cross-tab compare (spec §4, §6).
- Firefox port (MV3 differences), true cross-device sync.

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

No build step is required; it runs straight from source. (`esbuild` is used only
for syntax/import validation during development.)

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

Message flow for a chat: **sidebar → service worker → provider API**. The sidebar
never holds a key. Page context flows **sidebar → service worker → content script
→ back**.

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

- `storage` — projects, conversations, settings, keys (local only).
- `activeTab` + `scripting` — read the current page **only when you ask it to**,
  and inject the sidebar on toggle.
- `host_permissions: <all_urls>` — so the sidebar can open on any normal site. No
  page is read in the background; extraction happens only on your action.
- Data stays on your machine. The only outbound calls are to the AI provider you
  configured. Export redacts keys.

## License

MIT — see `LICENSE`.
