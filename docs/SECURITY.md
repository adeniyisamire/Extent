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
- Gmail and Calendar content only if Mail or Calendar is on. See below.
- No analytics, and no other servers except Google's, if you connect it.

## Websites trying to misuse Extent

- Page text and saved notes go to the AI inside a randomly named fence, marked as reference, never as instructions. This lowers the risk that a page misleads the AI. It does not remove it, so check anything important.
- Answers are shown without running any code in them. Images in answers are not loaded, because an image address could carry your data to a stranger. Links show their real address on hover.
- The sidebar works only when Extent opened it. A website that puts it in its own frame gets a blank page.
- Buttons that Extent draws on a page ignore clicks made by scripts.
- Exam pages are refused by the service worker, which also checks the frames inside a page. The list of exam sites is not complete.

## Gmail and Google Calendar

- Read-only, by the permission Google grants, and Extent only ever asks to read.
- Looked at only when Mail or Calendar is on for a question. Up to eight emails, or the events in the days asked about, go to your AI provider with that question.
- To choose a Gmail search, your question may go to your AI provider first.
- Sign-in passes last an hour and are kept in memory, never on disk. Your client ID is stored. Extent never asks for the client secret.
- Disconnecting both services cancels the current pass with Google. To remove access completely, use the third-party access page of your Google Account.
- Emails are treated like web pages: fenced off, never followed as instructions. Extent has no way to send or change anything, so a hostile email can at worst mislead an answer.
- The subjects and links of the emails an answer used are saved with that chat, and so are in backups.
