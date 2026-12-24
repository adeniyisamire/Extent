# Security and privacy

## Keys

- Stored unencrypted in `chrome.storage.local` on your computer. The service worker locks that storage, so websites and content scripts can't read it.
- Sent only to the provider they belong to, in a header, never in an address.
- The settings page reads them to edit and test them. The sidebar gets a copy of the settings without keys. Backups leave them out.

## What leaves your computer

- Your question, the recent chat, and the active project's goal, notes and saved notes.
- Page text only if Page is on, and a picture of the tab only if Screen is on, when you ask. The page's Read my screen button turns Screen on and asks.
- Selected text, when you press a writing tool. Save keeps it on your computer until a later question in that project.
- All of it goes to the provider that answers. If "try the others" is on in Settings, that can be any provider you turned on.
- No analytics, and no other servers.

## Websites trying to misuse Extent

- Page text and saved notes go to the AI inside a randomly named fence, marked as reference, never as instructions. This lowers the risk that a page misleads the AI. It does not remove it, so check anything important.
- Answers are shown without running any code in them. Images in answers are not loaded, because an image address could carry your data to a stranger. Links show their real address on hover.
- The sidebar works only when Extent opened it. A website that puts it in its own frame gets a blank page.
- Buttons that Extent draws on a page ignore clicks made by scripts.
- Exam pages are refused by the service worker, which also checks the frames inside a page. The list of exam sites is not complete.

## If you add account connectors

- Use `chrome.identity.launchWebAuthFlow` with PKCE, and the narrowest scopes that work.
- Store tokens under `extent.token.<id>` in `chrome.storage.local`, and leave them out of `exportAll()`.
- Show the source address and time of anything fetched.
