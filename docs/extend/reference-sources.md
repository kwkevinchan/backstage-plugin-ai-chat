English | [繁體中文](../zh-TW/extend/reference-sources.md)

# Let Users Reference Your Data in a Message

- **Main interfaces**: `AiChatReferenceSourceBlueprint` (`@kwkevinchan/backstage-plugin-ai-chat-react/alpha`), `createAiChatReferenceSourcesApi` (`@kwkevinchan/backstage-plugin-ai-chat`)
- **Code location**: `plugins/ai-chat-react/src/references.ts#AiChatReferenceSourceProps`, `plugins/ai-chat/src/application/referenceSourcesApi.ts#createAiChatReferenceSourcesApi`, `plugins/ai-chat/src/domain/references.ts#referenceOf`

Next to the input box, there is an "add reference" menu. The user selects a source, the screen opens a dialog, and the user selects what to reference in it. The selected references show above the input box, and go with the next message. This page adds a source to the menu. The example source lists the pages of a runbooks backend plugin. When the user selects a page, its summary becomes a text reference.

## When to Use, When Not to Use

**When to use**

- Users often give data from your plugin to the model, for example a runbook, an incident or a part of a log.
- This data is not in the Software Catalog, or the user wants to reference a piece of content, not a full entity.

**When not to use**

- The user wants to reference an entity of the Software Catalog: the menu already has the built-in **Catalog entity** source.
- You want to open the chat from a page of your plugin, with references: use `references` of `useAiChatPanel`. See [Open the Side Panel from Your Plugin with a Prompt](launch-from-your-plugin.md).
- The model must read the data itself: make a Backstage action that the model calls. See [03 — Add Backstage Actions as Toolsets](../user-guide/03-add-backstage-actions.md).

## Complete Example

The source is in the frontend package of your plugin. The `dependencies` of the package must have `@kwkevinchan/backstage-plugin-ai-chat-react` and `@backstage/core-plugin-api`. The example assumes that the runbooks backend plugin has a `GET /pages` route that returns `{ pages: [{ title, summary, path }] }`.

`src/RunbookPagesSource.tsx`:

```tsx
import { useEffect, useState } from 'react';
import {
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from '@backstage/core-plugin-api';
import type {
  AiChatReferenceSource,
  AiChatReferenceSourceProps,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';

type RunbookPage = { title: string; summary: string; path: string };

function RunbookPages(props: AiChatReferenceSourceProps) {
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);
  const [pages, setPages] = useState<RunbookPage[]>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const base = await discoveryApi.getBaseUrl('runbooks');
      const response = await fetchApi.fetch(`${base}/pages`);
      if (!response.ok) throw new Error(`runbooks: ${response.status}`);
      const body = (await response.json()) as { pages: RunbookPage[] };
      if (!cancelled) setPages(body.pages);
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [discoveryApi, fetchApi]);

  if (failed) return <p>The runbooks could not be read.</p>;
  if (!pages) return <p>Loading…</p>;
  return (
    <ul>
      {pages.map(page => (
        <li key={page.path}>
          {page.title}{' '}
          <button
            type="button"
            onClick={() => {
              props.onAdd([
                {
                  kind: 'text',
                  text: page.summary,
                  title: page.title,
                  url: page.path,
                },
              ]);
              props.onClose();
            }}
          >
            Add
          </button>
        </li>
      ))}
    </ul>
  );
}

export const runbookPagesSource: AiChatReferenceSource = {
  id: 'runbook-pages',
  title: 'Runbook page',
  component: RunbookPages,
};
```

### New Frontend System

`src/alpha.tsx`:

```tsx
import { createFrontendPlugin } from '@backstage/frontend-plugin-api';
import { AiChatReferenceSourceBlueprint } from '@kwkevinchan/backstage-plugin-ai-chat-react/alpha';
import { runbookPagesSource } from './RunbookPagesSource';

export const runbookPagesReference = AiChatReferenceSourceBlueprint.make({
  name: 'runbook-pages',
  params: runbookPagesSource,
});

export default createFrontendPlugin({
  pluginId: 'runbooks',
  extensions: [runbookPagesReference],
});
```

Add this plugin to the `features` of the app, or let the app discover it.

### Legacy Frontend System

In `packages/app/src/apis.ts` of the app (or where you keep the API factories):

```ts
import { createApiFactory } from '@backstage/core-plugin-api';
import { createAiChatReferenceSourcesApi } from '@kwkevinchan/backstage-plugin-ai-chat';
import { aiChatReferenceSourcesApiRef } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { runbookPagesSource } from './RunbookPagesSource';

export const referenceSourcesApi = createApiFactory({
  api: aiChatReferenceSourcesApiRef,
  deps: {},
  factory: () => createAiChatReferenceSourcesApi([runbookPagesSource]),
});
```

Put `referenceSourcesApi` in the `apis` of `createApp`.

## Step-by-Step Explanation

### The Source

`AiChatReferenceSource` has three fields:

| Field       | Content                                                           |
| ----------- | ----------------------------------------------------------------- |
| `id`        | The id of the source. It must be different from the other sources |
| `title`     | The name that the menu shows                                      |
| `component` | The component that the user sees in the dialog to select          |

- The menu lists the sources in the order of registration.
- If the same `id` is registered two times, the first registration is used. The later one is not used, and the browser console shows a warning.
- A source with an empty `id`, `title` or `component` is not used, and the console shows a warning.

### What the Component Receives

- `onAdd(references)`: adds references to the message that the user writes. You can call it many times.
- `onClose()`: closes the dialog. The example closes it after the add.

### The Shape of a Reference

`onAdd` takes an array of `ChatReferenceInput`. Each reference is one of these two:

| `kind`   | Fields                                 | Use                                                |
| -------- | -------------------------------------- | -------------------------------------------------- |
| `entity` | `entityRef`                            | One entity of the Software Catalog                 |
| `text`   | `text`, and optional `title` and `url` | A piece of text, for example the summary of a page |

Before the add, the chat screen checks each reference:

- `entityRef` must have a kind, for example `component:default/payments`. A reference without a kind is not added, and the console shows a warning. The entity ref changes to lower case, and gets `default` when it has no namespace.
- NUL characters are removed from `text`. A text with only white space is not added.
- If `text` is longer than the limit, it is cut, and the reference is marked as cut. The default limit is 4000 characters. `title` has at most 200 characters.
- `url` must be an `http:` or `https:` URL, or a path that starts with `/`, with at most 2000 characters. If not, the `url` is dropped, and the reference is added without it.
- A reference that is the same as one already added is not added again.
- A message carries at most `aiChat.input.references.maxPerMessage` references (1 to 5, default 5). The references over the limit are not added, and the screen shows `A message carries at most N references.`. When the message is full, the menu items cannot be selected.

### After the Message Is Sent

- The references go to the backend with the message, and then to the model.
- The backend reads each entity reference one time, as the user, before it writes the message. If the entity does not exist, the user cannot read it, or the catalog does not answer in time, the reference is stored as `readable: false`, with no content, and the message continues.
- A text reference goes to the model as it is. Do not put secrets or data that the user must not see in it.

### When the Component Fails

If the component throws an error, the dialog shows `This source does not work now.`. The menu and the input box continue to work.

## How to Test

Render `component` directly, and give `discoveryApi` and `fetchApi` with `TestApiProvider`:

```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TestApiProvider } from '@backstage/test-utils';
import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { runbookPagesSource } from './RunbookPagesSource';

it('adds the page that the user picks', async () => {
  const onAdd = jest.fn();
  const onClose = jest.fn();
  const fetchApi = {
    fetch: jest.fn(async () => ({
      ok: true,
      json: async () => ({
        pages: [
          {
            title: 'Restart payments',
            summary: 'Drain the pods one at a time.',
            path: '/docs/runbooks/restart-payments',
          },
        ],
      }),
    })),
  };
  const Source = runbookPagesSource.component;
  render(
    <TestApiProvider
      apis={[
        [discoveryApiRef, { getBaseUrl: async (id: string) => `/api/${id}` }],
        [fetchApiRef, { fetch: fetchApi.fetch as unknown as typeof fetch }],
      ]}
    >
      <Source onAdd={onAdd} onClose={onClose} />
    </TestApiProvider>,
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Add' }));
  expect(fetchApi.fetch).toHaveBeenCalledWith('/api/runbooks/pages');
  expect(onAdd).toHaveBeenCalledWith([
    {
      kind: 'text',
      text: 'Drain the pods one at a time.',
      title: 'Restart payments',
      url: '/docs/runbooks/restart-payments',
    },
  ]);
  expect(onClose).toHaveBeenCalled();
});
```

- The test makes sure that the component reads the correct route, that `onAdd` receives one text reference, and that the dialog closes.
- Run it with `CI=true yarn test`.
- To check the blueprint, use `createExtensionTester` from `@backstage/frontend-test-utils` and read `AiChatReferenceSourceBlueprint.dataRefs.referenceSource`. Do it the same way as the third test in [Draw a Custom Card for a Tool Result](tool-result-views.md).

## Common Mistakes

| Situation                                                          | Cause and fix                                                                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| The menu does not have this source                                 | The plugin is not in the app, or another source uses the same `id`. Look for warnings that start with `ai-chat:` in the console |
| After Add, no reference shows above the input box                  | The entity ref has no kind, or the text is empty. The console shows `a reference needs an entity ref with a kind, or a text`    |
| The reference is added, but its `url` is gone                      | The `url` is not an `http:` or `https:` URL, and is not a path that starts with `/`                                             |
| The dialog shows `This source does not work now.`                  | The component threw an error. Show a failed read as a state. Do not throw an error                                              |
| The model says that it cannot read this entity                     | The entity does not exist, or the user has no permission to read it. The reference is `readable: false`                         |
| In the legacy frontend system, only the sources of one plugin show | The app has two factories for `aiChatReferenceSourcesApiRef`. Make one list                                                     |

## Related

- [15 — Use the Chat](../user-guide/15-use-chat.md)
- [Configuration reference: Model Input and User Input](../reference/configuration.md#model-input-and-user-input)
- [Public Interfaces](../public-interfaces.md)
- [Glossary](../glossary.md)
