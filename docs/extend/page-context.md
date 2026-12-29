English | [繁體中文](../zh-TW/extend/page-context.md)

# Contribute Page Context from Your Plugin

- **Main interfaces**: `useAiChatPageContext`, `aiChatPageContextApiRef`, `PageContextContribution`, `PageContextProvider` (`@kwkevinchan/backstage-plugin-ai-chat-react`)
- **Code location**: `plugins/ai-chat-react/src/pageContext.ts#aiChatPageContextApiRef`, `plugins/ai-chat-react/src/application/useAiChatPageContext.ts#useAiChatPageContext`, `plugins/ai-chat/src/application/pageContextStore.ts#createAiChatPageContextStore`, `plugins/ai-chat/src/application/prepareMessagePage.ts#buildMessagePageContext`, `plugins/ai-chat-backend/src/application/page/pageContext.ts#resolvePageContextForMessage`

When the user asks a question from the AI Chat side panel, AI Chat automatically attaches basic context for the current route and can generate a lightweight page card from `aiChat.pageContext.routes`. If your plugin holds rich in-memory state that is not visible in the DOM (such as an unsaved form draft, active filters, or a chart summary), or wants to declare page-scoped tools directly from React, call `useAiChatPageContext` inside your page component.

## When to Use, When Not to Use

**When to use**

- Your plugin page has in-memory state (for example form drafts, selected rows, or chart summaries) that DOM scraping cannot reliably capture.
- Your plugin wants to attach a page-specific label, parameters, entity reference, or relevant tool ids without requiring operators to add `aiChat.pageContext.routes` entries.
- Nested components (such as an open drawer or detail pane inside a list page) need to refine the page context while mounted and restore the parent context on unmount.

**When not to use**

- A route already has all needed parameters in the URL path or query string: configure `aiChat.pageContext.routes` in `app-config.yaml` instead. See [09 — Attachments and Input](../user-guide/09-attachments-and-input.md).
- You want to add an explicit button that opens the chat panel with a prompt or references: use `AiChatLauncher` or `useAiChatPanel`. See [Open the Side Panel from Your Plugin with a Prompt](launch-from-your-plugin.md).
- You want to add a searchable item picker to the "Add reference" menu: use `AiChatReferenceSourceBlueprint`. See [Let Users Reference Your Data in a Message](reference-sources.md).

## Complete Example

The page component lives in your plugin's frontend package. Add `@kwkevinchan/backstage-plugin-ai-chat-react` to `dependencies`. Your plugin does not need to depend on `@kwkevinchan/backstage-plugin-ai-chat`.

`src/DeployWizardPage.tsx`:

```tsx
import { useState } from 'react';
import { useAiChatPageContext } from '@kwkevinchan/backstage-plugin-ai-chat-react';

export function DeployWizardPage(props: {
  deployId: string;
  entityRef: string;
}) {
  const [canaryPercent, setCanaryPercent] = useState(10);
  const [notes, setNotes] = useState('');

  // Pass a lazy callback so nothing runs on React re-renders;
  // it is evaluated only when the user sends, inserts, or queues a message.
  useAiChatPageContext(() => ({
    label: `Deploy Wizard (${props.deployId})`,
    entityRef: props.entityRef,
    params: {
      deployId: props.deployId,
      stage: 'canary',
    },
    actions: ['acme:get-deploy', 'acme:validate-rollout'],
    data: {
      draft: {
        canaryPercent,
        notes,
      },
    },
  }));

  return (
    <main>
      <h1>Deploy {props.deployId}</h1>
      <label>
        Canary %
        <input
          type="number"
          value={canaryPercent}
          onChange={e => setCanaryPercent(Number(e.target.value))}
        />
      </label>
      <textarea value={notes} onChange={e => setNotes(e.target.value)} />
    </main>
  );
}
```

## Step-by-Step Explanation

### Static Object vs. Lazy Callback

`useAiChatPageContext` accepts either a static `PageContextContribution` object or a lazy callback `() => PageContextContribution | undefined` (or `undefined` to temporarily contribute nothing):

- **Lazy callback (recommended for changing state)**: registration happens once on mount and stays stable across re-renders without rewriting the registry. The callback is invoked on demand only when the user sends, inserts, or queues a message, always reading the latest state.
- **Static object**: convenient when the values are already cheap to build; the latest object is read on demand through a ref without re-registering.
- **Automatic cleanup**: unmounting the component removes its registration automatically.

### Fields of `PageContextContribution`

| Field       | Type                             | Effect                                                                                                                                                                                                                                   |
| ----------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`     | `string`                         | Human-readable page label; overrides any label from `aiChat.pageContext.routes`                                                                                                                                                          |
| `entityRef` | `string`                         | Valid Backstage entity reference (`[kind:][namespace/]name`); overrides the route-derived entity reference                                                                                                                               |
| `params`    | `Record<string, string>`         | Key/value parameters describing the view; merged on top of matched route parameters (on matched routes, include `label`, `actions`, or `data` alongside custom `params` so they are not filtered by the route's `queryParams` whitelist) |
| `actions`   | `readonly string[]`              | Relevant tool ids; overrides matched route `actions` and is intersected by the backend with tools offered to the Session                                                                                                                 |
| `data`      | `ChatPageContext['data']` (JSON) | Structured state (string or JSON object/array) not visible in the DOM; goes into the page card the model gets; the DOM outline is read only when the model calls `read_current_page`                                                     |

### Precedence and Fallback

Page context resolves in this order:

1. **Mounted plugin hook** (`useAiChatPageContext`) — when nested components both call `useAiChatPageContext`, the innermost (most recently mounted) active component wins. If it returns `undefined` or throws, evaluation falls through to the next outer registration.
2. **Configured routes** (`aiChat.pageContext.routes`).
3. **Built-in route rules** (Catalog and TechDocs).

The DOM outline is captured on every route, whatever this order gives: the model gets the page card, and reads the outline with `read_current_page` when it needs it.

If `aiChat.input.pageSnapshot.enabled` is `false`, or the user is on the standalone `/ai-chat` page, the hook is not evaluated and only basic `path` / `entityRef` routing applies.

### Security Boundary

All hook fields (`label`, `params`, `actions`, `data`, `entityRef`) are treated as **untrusted client input** by the backend:

- `actions` are always intersected with the tools currently offered to the Session (respecting permissions, enabled toolsets, agent toolsets, and `policy: deny`). Write tools still require user approval.
- All text and structured `data` pass through `sanitizePageContext` for secret/credential redaction and size/depth limits.
- The model receives the sanitized card wrapped inside a per-run randomized boundary nonce (`<current_page_card nonce="...">`) with embedded boundary tags neutralized and the untrusted-data notice prepended.

### When the AI Chat Plugin Is Not Installed

`useAiChatPageContext` looks up `aiChatPageContextApiRef` optionally via `useApiHolder()`. When the AI Chat plugin is not installed in the Backstage app, the hook is a safe no-op and never invokes the callback.

### What the App Must Do

Nothing extra: both the New Frontend System (`@kwkevinchan/backstage-plugin-ai-chat/alpha`, via `api:ai-chat/page-context`) and the legacy frontend system (`aiChatPlugin`) automatically provide `aiChatPageContextApiRef`.

## How to Test

Provide a mock `aiChatPageContextApiRef` with `TestApiProvider` and invoke `getCurrent()` to verify what your component contributes on demand:

```tsx
import { render } from '@testing-library/react';
import { TestApiProvider } from '@backstage/test-utils';
import {
  aiChatPageContextApiRef,
  type AiChatPageContextApi,
  type PageContextContribution,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { DeployWizardPage } from './DeployWizardPage';

it('contributes deploy draft context lazily', () => {
  let activeReader: (() => PageContextContribution | undefined) | undefined;
  const pageContextApi: AiChatPageContextApi = {
    register(provider) {
      activeReader = provider;
      return () => {
        activeReader = undefined;
      };
    },
    getCurrent: () => activeReader?.(),
  };

  const { unmount } = render(
    <TestApiProvider apis={[[aiChatPageContextApiRef, pageContextApi]]}>
      <DeployWizardPage deployId="42" entityRef="component:default/payments" />
    </TestApiProvider>,
  );

  expect(pageContextApi.getCurrent()).toEqual({
    label: 'Deploy Wizard (42)',
    entityRef: 'component:default/payments',
    params: { deployId: '42', stage: 'canary' },
    actions: ['acme:get-deploy', 'acme:validate-rollout'],
    data: { draft: { canaryPercent: 10, notes: '' } },
  });

  unmount();
  expect(pageContextApi.getCurrent()).toBeUndefined();
});
```

Run it with `CI=true yarn test`.

## Common Mistakes

| Situation                                          | Cause and fix                                                                                                               |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Context is missing on sent messages                | Check that `aiChat.input.pageSnapshot.enabled` is `true` and the user did not remove the Page chip in the composer          |
| Listed `actions` do not appear in the model prompt | The backend intersects `actions` with tools offered to the Session; verify permissions, enabled toolsets, and tool policies |
| Sensitive values in `data` appear as `[redacted]`  | Expected: the backend redacts credential/secret patterns before persisting or sending page context to the model             |
| Parent component overrides child component context | Make sure both components use `useAiChatPageContext` (not custom manual `register` calls in a parent `useEffect`)           |
| Heavy serialization slows down typing on the page  | Pass a lazy callback `() => ({ ... })` instead of building a large object inline during every React render                  |

## Related

- [09 — Attachments and Input](../user-guide/09-attachments-and-input.md)
- [Open the Side Panel from Your Plugin with a Prompt](launch-from-your-plugin.md)
- [Public Interfaces](../public-interfaces.md)
- [Security Reference](../reference/security.md)
