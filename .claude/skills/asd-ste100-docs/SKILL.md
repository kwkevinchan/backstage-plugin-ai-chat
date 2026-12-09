---
name: asd-ste100-docs
description: >
  Write, rewrite, and review bilingual (English and Traditional Chinese)
  technical documentation using ASD-STE100 (Simplified Technical English,
  Issue 9) principles. Enforces short sentences, active voice, one fact per
  sentence, glossary consistency, and meaning fidelity across user guides,
  references, package READMEs, and code tours.
---

# ASD-STE100 Documentation Style Guide (EN + zh-TW)

Use this skill when writing, rewriting, or reviewing documentation in
`backstage-plugin-ai-chat`. It adapts ASD-STE100 (Issue 9, January 2025)
principles for bilingual software documentation in English (`docs/`,
`README.md`, `plugins/*/README.md`, `packages/ai-chat-harness/README.md`) and
Traditional Chinese (`docs/zh-TW/`, `README.zh-TW.md`).

## Source and Scope

This skill paraphrases the structural and grammatical principles of ASD-STE100
Issue 9 for bilingual software documentation.

- It does **not** reproduce ASD's copyrighted approved dictionary.
- ASD-STE100 defines English only; the Traditional Chinese (`zh-TW`) rules below
  adapt the same structural principles.
- Unofficial adaptation, not affiliated with or endorsed by ASD or STEMG.
  ASD-STE100 is a registered trademark of ASD.

See [`references/writing-rules.md`](references/writing-rules.md) for the full
rule catalog and before/after examples.

## Two Modes by Documentation Layer

Pick the mode that matches the target file before writing or editing:

| Mode                     | Applies to                                                                                                                                                        | Rule strength                                                                                                                                           |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Strict**               | `docs/glossary.md`, `docs/user-guide/`, `docs/reference/`, `docs/public-interfaces.md`, package `README.md` files (and `zh-TW` mirrors)                           | Enforce all sentence-length caps, active voice, simple tenses, condition-before-action, and zero hedging or filler adjectives.                          |
| **Plain (STE-flavored)** | `README.md`, `README.zh-TW.md`, `docs/README.md`, `docs/walkthrough.md`, `docs/architecture.md`, `docs/observability.md`, `docs/code-tour/` (and `zh-TW` mirrors) | Keep sentence-length caps, active voice, one-fact-per-sentence, and list structure. Allow natural software explanations and brief transition sentences. |

## Workflow: Meaning Fidelity First

1. **Read for exact technical meaning.** Identify every config key, default
   value, permission, HTTP status, security boundary, `path#symbol` reference,
   and link.
2. **Preserve every technical fact.** Split long sentences into two short
   sentences rather than dropping a precondition or default value.
3. **Apply the language-specific rules below.** Check sentence length, voice,
   tense, word choice, and list formatting.
4. **Preserve verbatim literals.** Keep UI labels, config keys, commands,
   paths, and `path#symbol` references exact in backticks or bold text.
5. **Check glossary alignment.** Match every technical term to
   `docs/glossary.md` (English) or `docs/zh-TW/glossary.md` (`zh-TW`).

## Core Rules — English

- **E1 — Sentence length**: Procedural sentences: at most **20 words**.
  Descriptive sentences: at most **25 words**.
- **E2 — One fact or one action per sentence.** Split compound sentences joined
  by semicolons, em-dashes, or chained clauses.
- **E3 — Active voice and simple tenses.** Name the actor (`The backend checks
permissions`, not `Permissions are checked`).
- **E4 — Condition before action.** Write `If the URL targets a private IP, the
backend rejects the request.`
- **E5 — One word for one meaning.** Use the same verb and noun throughout a
  document. Follow `docs/glossary.md`.
- **E6 — Keep articles and `that`.** Avoid telegraph style.
- **E7 — No hedging or marketing adjectives.** Use `can`, `will`, or `must`.
  Remove empty adjectives such as `robust`, `seamless`, `powerful`, and
  `effortless`.
- **E8 — Short noun clusters.** Limit noun stacks to at most 3 nouns.
- **E9 — No open-ended `etc.`.** List every item, or link to the full list.

## Core Rules — Traditional Chinese (`zh-TW`)

- **Z1 — Sentence length**: Procedural sentences: at most **30 units**.
  Descriptive sentences: at most **40 units** (1 Chinese character = 1 unit;
  1 English word, number, or identifier = 1 unit; punctuation = 0 units).
- **Z2 — One fact or one action per sentence (一句一事).**
- **Z3 — Active voice (主動語態).** State who performs the action.
- **Z4 — Concrete verbs (具體動詞).** Replace empty verbs (`進行設定` → `設定`).
- **Z5 — Condition before action (條件在前，動作在後).**
- **Z6 — Fixed modal verbs.** Use `必須`, `不得`, and `可以`.
- **Z7 — Short noun clusters.** Limit stacked nouns to at most 3 nouns.
- **Z8 — No open-ended markers (`等` or `之類`).** List every item, or link to
  the full list.
- **Z9 — Glossary consistency.** Use exact terms from `docs/zh-TW/glossary.md`.

## Shared Structure Rules (Both Languages)

- **S1 — Key information first.** Put the direct answer at the start.
- **S2 — One topic per paragraph, at most 6 sentences.**
- **S3 — Lists for three or more parallel items.**
- **S4 — Numbered lists for procedures.**
- **S5 — Warnings state the rule first, consequence second.**

## Never Break Repository Gates

```bash
yarn prettier:check
yarn check:docs:selftest && yarn check:docs
node scripts/check-boundaries.mjs --tracked
```
