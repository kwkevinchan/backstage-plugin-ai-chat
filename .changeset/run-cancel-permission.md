---
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Add the permission `ai-chat.run.cancel` (`aiChatRunCancelPermission`), on the session resource like `ai-chat.session.read`, with the same conditions. Stopping a run needs the read of the session first, then this permission. With the permission framework off only the owner can stop a run, as before. A policy that returns ALLOW lets everyone who can read the session stop its run; DENY refuses even the owner; CONDITIONAL applies its conditions. A caller who may not stop the run gets `404`, as for a session that does not exist. With the framework on, a policy that allows every permission now lets a sharee stop the run of the owner; return `isSessionOwner` for this permission to keep the owner only.
