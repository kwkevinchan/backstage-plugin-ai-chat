---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Accept JSON bodies up to 256 KB, so that the longest message and references the schemas allow are no longer refused with 413 when they are written in a language whose characters take 3 bytes in UTF-8, such as Chinese. A larger body is still refused with 413.
