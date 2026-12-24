# Extent

An AI assistant beside every web page, for Chrome and Edge. It remembers your projects, shows what each answer is based on, and works with the AI you choose: OpenAI, Anthropic, Google Gemini, or a free model on your own computer through Ollama.

## What it does

- **Ask beside any page.** Three circles sit on every page: yellow writes, green reads your screen, blue opens the chat. Settings can swap them for one small tab. The toolbar icon and Alt+Shift+A work too. Drag its left edge to resize it.
- **See what an answer rests on.** Turn on Page or Screen to include what you are looking at. A bracket beside each answer turns pink when it had a page, your screen or your project to work from, and the line below names them.
- **Keep project memory.** Each project has a goal, notes, its own chat, and notes you saved. Save an answer, or select text on any page and choose Save; page links are kept. Later questions in that project use them.
- **Follow answers as they are written.** Stop at any time. An answer carries on if you move to another page, and Extent stays open.
- **Ask about your mail and calendar.** Connect Gmail and Google Calendar in Settings, then turn on Mail or Calendar for a question. Extent can only read them. Each answer links to the emails and events it was given.
- **Write on the page.** Select text to explain, rewrite, shorten or fix it. Or describe what you need, and insert it at your cursor.

Extent switches itself off on known exam and quiz pages, including ones inside a frame. It does not try to get around LockDown Browser, proctoring software or managed-device rules.

## Install

1. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select this folder. There is nothing to build.
3. The settings page opens. Turn on an AI, and paste a key or start Ollama.

Needs Chrome or Edge 123 or later.

**Updating from an earlier version:** copy these files over the ones in the folder you loaded before, then press the reload arrow on Extent's card. Chrome ties your projects and keys to that folder. If you load a new folder instead, download a backup from the old version first and restore it in the new one; keys have to be pasted again.

## Limits

- Google works through your own free Google project. Settings walks you through it. Google may ask you to sign in again now and then, and letting other people use your project means passing Google's review.
- Gmail and your main calendar only. Attachments are named but not read, and Extent can't send, change or delete anything.
- Very small models make mistakes. In a check on 24 December 2026, Qwen 2.5 1.5B read a page correctly, and Llama 3.2 1B got figures wrong. `gemma3:4b` or larger is a better start.
- It can't read PDFs in the browser's viewer or Google Docs as text. Use Screen there, and Copy instead of Replace.
- On a very long page it reads the opening and the parts that best match your question, and says so.
- Text boxes inside embedded frames don't get the writing tools.
- No sync between computers, and no Firefox version.

## Tests

`npm install && npx playwright install chromium && npm test`

The tests load the extension in Chromium with a pretend AI and pretend websites. They do not contact the real OpenAI, Anthropic, Gemini or Google services, and they do not run in Edge.

To see how a real model does with Extent's prompts, start Ollama and run `node tests/real-model.mjs gemma3:4b`.

## How it is built

```
src/background/service-worker.js  makes every AI call and every change to projects and chats
src/sidebar/                      the conversation
src/content/content-script.js     the on-page buttons, writing tools, page reading, and the sidebar's frame
src/options/                      settings
src/common/                       storage, theme, exam pages
src/lib/providers/                one file per AI, plus time limits, retry and fallback
src/lib/google.js                 Gmail and Calendar, read-only
src/lib/memory/                   what the AI is given with each question, and what to look up
src/lib/markdown.js               shows answers safely
```

See `docs/SECURITY.md` for how keys and page content are handled.

## Licence

MIT, see `LICENSE`. The typeface, Atkinson Hyperlegible Next, is under the SIL Open Font License, see `src/fonts/LICENSE.txt`.
