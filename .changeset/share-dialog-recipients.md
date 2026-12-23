---
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

Redesign the share dialog. The recipient is picked from a search menu that lists the users and groups the caller can share with, instead of a typed ref; a candidate found through another catalog kind shows that entity and the recipient. A "Share with" choice offers "Anyone signed in with the link" when the backend allows it; for that choice, "Include tool outputs" is unchecked unless the user changed it. "Copy link" is shown only while the session has a share that is not stopped, and an error is shown when the list of shares cannot be loaded. The list of shares and the "Live sharing with" banner show the display name of a named recipient with its ref, and "Anyone signed in with the link" for a signed-in share. `AiChatApi` gets `searchShareRecipients`, which calls `GET /share-recipients`.
