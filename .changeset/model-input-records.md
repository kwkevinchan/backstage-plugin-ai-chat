---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

The owner of a session sees what the model got in each step of a run. Only what the log cannot give again is stored; the messages are made again from the log.

- The core has a new port, `ModelInputLog` (`AdvanceRunDeps.modelInputs`, optional). After `step.started` and before it calls the model, `callModel` gives it the record of the step: the system prompt of the agent with the notice about tool output, the instructions the loop adds (the list of skills, the note to plan first), the text of the context providers, the tools, and the decisions of the budget (`ModelInputLayout`: the items the messages come from, the summary, the segments left out, the outputs shortened and the images left out, by `seq`). How the input is made does not change. `modelInputOf` also returns the layout, and `modelInputOfRecord(items, record)` makes the same input again from the log.
- The backend stores the records in two new tables (migration `20260111000000_model_inputs.js`): `model_input_parts` keeps the system prompt, the instructions and the tools once per session, by a hash of their content, and `model_inputs` has one row per step. Both go with the session (foreign keys with cascade), so the retention of sessions also removes them. `GET /sessions/:id/runs/:runId/model-inputs` gives the owner each step, made again; the system prompt of the agent is left out, only its length is given. A sharee, or any other user, gets 404.
- The chat has a closed "What the model saw" under the usage line of each run that ended, with a closed block per step: the messages as the model got them, the instructions, the context, the tools and what the budget left out or shortened. A sharee does not see it. `AiChatApi` has `listModelInputs`.
