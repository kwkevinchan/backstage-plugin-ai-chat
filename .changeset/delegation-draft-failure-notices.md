---
'@kwkevinchan/backstage-plugin-ai-chat': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Surface delegation plan drafting failures and missing-information outcomes instead of failing silently without a confirmation card. The backend now logs a `warn` (without conversation or plan contents) on drafting failure, reports dedicated fixed messages for draft timeout, invalid model output format, and empty steps, and instructs the model not to claim a confirmation card exists on failure or `information_missing`. The frontend now shows a `More info needed` warning badge and pinned notice outside collapsed work steps (cleared once a later `propose_delegation` call succeeds), surfaces `/delegations/drafts` load errors with a **Retry** button without clobbering drafts when `/delegations` fails, and retries a failed `/input-config` request once.
