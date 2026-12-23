---
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Check a named share against the catalog when it is created. `subjectRef` must be a User or Group that `aiChat.sharing.recipients` allows and that the caller can see; otherwise the response is 400 `InvalidShare`. A ref that is not in the catalog used to be accepted and is now refused. An organization that has not imported its people can share with every signed-in user (`audience: 'signed-in'`) instead. When `aiChat.sharing.recipients` is left out, the default is User and Group. Any other kind is only a way to find people: the share follows `ownedBy` and is stored as that user or group, fixed at creation. `GET /share-recipients` searches those candidates with the caller's credentials. `CreateChatShareRequest.viaRef` is optional, used only for that check, and is not stored.
