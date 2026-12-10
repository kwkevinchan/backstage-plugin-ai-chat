English | [繁體中文](../zh-TW/code-tour/README.md)

# Code Tour

This tour helps you read the code of this repository. Each page answers one question. It gives the summary first, and then uses `file path#symbol` to point to the code. It tells what to look for in that code, and why it is designed that way. The last section of each page lists the rules and the tests that guard them.

Reference version: `0cd9dd1`. The terms follow the [glossary](../glossary.md). `yarn check:docs` checks each `path#symbol`.

The sections of each page are, in order: Question, Summary, Narrative, Diagram, Step-by-step, Rules, Related.

| #   | Page                                                         | The question that the page answers                                                                              |
| --- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| 01  | [Code Map](01-map.md)                                        | Which packages are there? How is each package layered? In which direction can dependencies go?                  |
| 02  | [The Loop of a Run](02-run-loop.md)                          | What moves a Run forward? With many backends, how is it certain that only one writes?                           |
| 03  | [Approvals and Permissions](03-approvals-and-permissions.md) | In which layer are the tool policy, the approval and the Backstage permissions?                                 |
| 04  | [Streaming and Reconnect](04-streaming-and-reconnect.md)     | How does the reply get to the page? After a disconnect, how does the page connect again without duplicates?     |
| 05  | [Queue, Inserted Messages and Tabs](05-queue-and-tabs.md)    | Where does a new message go during a Run? How do two tabs stay the same?                                        |
| 06  | [Async Tasks](06-async-tasks.md)                             | How is a long task handed off, how is the approver proved, and how is the status read back?                     |
| 07  | [External Runtime Modules](07-modules.md)                    | How does a module hand a full Run to an external platform? Which parts does this plugin still handle?           |
| 08  | [Module: A2A](08-module-a2a.md)                              | How is a message given to an A2A Agent? How does `input-required` go back to the same task?                     |
| 09  | [Module: Workflow Webhook](09-module-workflow.md)            | How is a message given to a workflow engine that only answers HTTP? What happens when the workflow is too slow? |
| 10  | [Module: Dify](10-module-dify.md)                            | How is a message given to a Dify chat App? How does the next message continue the same conversation?            |
| 11  | [Tests and CI](11-tests-and-ci.md)                           | Which layer of tests finds a problem? What does each CI check check?                                            |

## Suggested reading order

1. Read [01](01-map.md) first, to know what each folder holds and who can import whom.
2. Then read [02](02-run-loop.md). All the other pages build on this loop.
3. To change the screen or the frontend, then read [04](04-streaming-and-reconnect.md) and [05](05-queue-and-tabs.md).
4. To change tools, permissions or security rules, then read [03](03-approvals-and-permissions.md) and [06](06-async-tasks.md).
5. To write or change an external runtime module, first read [07](07-modules.md), then the page of the module that you change ([08](08-module-a2a.md), [09](09-module-workflow.md) or [10](10-module-dify.md)). The three pages have the same depth.
6. Before you send a PR, read [11](11-tests-and-ci.md).

To see first how one message runs from the view of the user, read [How one message runs](../how-it-works.md).
