# ASD-STE100 Writing Rules Reference (EN + zh-TW)

Detailed rule reference and before/after examples for
[`SKILL.md`](../SKILL.md).

## 1. Rule Summary by Category

| Category               | English rule (ASD-STE100 Issue 9 principles)                                                                    | Traditional Chinese adaptation (`zh-TW`)                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **Words**              | One word = one meaning. Follow `docs/glossary.md`. Replace nominalizations (`perform validation` → `validate`). | 一詞一義，對齊 `docs/zh-TW/glossary.md`。用具體動詞取代虛化動詞（`進行驗證` → `驗證`、`提供支援` → `支援`）。 |
| **Noun clusters**      | Maximum 3 nouns in a row.                                                                                       | 名詞串不超過 3 個名詞。                                                                                       |
| **Verbs & voice**      | Active voice and simple tenses.                                                                                 | 主動語態，寫出執行者（`後端`、`前端`、`模組`）。                                                              |
| **Modality**           | Use `must`, `must not`, `can`, `will`. Avoid `should` or `might` for deterministic behavior.                    | 只用 `必須`、`不得`、`可以`。                                                                                 |
| **Sentence length**    | Procedural: ≤ 20 words. Descriptive: ≤ 25 words.                                                                | 步驟句：≤ 30 單位。描述句：≤ 40 單位。                                                                        |
| **Sentence structure** | One fact or action per sentence. Put the condition before the action.                                           | 一句一事。條件在前，動作在後。不用雙重否定。                                                                  |
| **Paragraphs & lists** | One topic per paragraph, at most 6 sentences. Bullet list for 3+ parallel items. Never end with `etc.`.         | 一段一個主題，不超過 6 句。3 個以上並列項用項目清單。不得用「等」或「之類」結尾。                             |
| **Warnings & notes**   | First sentence: the rule. Second sentence: the consequence.                                                     | 第一句寫規則；第二句寫違反的後果。                                                                            |
| **Literals**           | Keep UI labels, config keys, paths, commands, and `path#symbol` refs verbatim in backticks or bold text.        | 介面文字、設定鍵、路徑、指令與 `path#symbol` 維持原文。                                                       |

## 2. Before / After Examples

### Example A — Condition Before Action

- **Before**: Set `aiChat.sharing.enabled: true` if you want users to share sessions.
- **After**: If you want users to share sessions, set `aiChat.sharing.enabled: true`.
- **zh-TW Before**: 設定 `aiChat.sharing.enabled: true`，如果你想讓使用者分享對話。
- **zh-TW After**: 若要允許使用者分享對話，請設定 `aiChat.sharing.enabled: true`。

### Example B — Security Warning

- **Before**: Remember that you should not disable SSRF checks on production endpoints because internal services could be reached.
- **After**: Do not set `allowPrivateAddresses: true` in production. Allowing private addresses lets external URLs reach internal network services.
