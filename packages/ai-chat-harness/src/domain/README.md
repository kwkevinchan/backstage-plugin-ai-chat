# `domain`

The rules of the agent loop: records, the next action, the tool policy, and how records become model input. It imports only `domain`, does no I/O, and has nothing asynchronous.

`modelInput/` turns records into model messages: `segments.ts` cuts the log into steps and messages, `pageContext.ts`, `references.ts`, and `toolResults.ts` write their text, `layout.ts`, `trim.ts`, and `budget.ts` keep the input within the budget, and `notices.ts` holds the fixed texts.
