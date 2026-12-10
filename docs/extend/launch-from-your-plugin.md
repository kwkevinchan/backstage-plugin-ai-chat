English | [繁體中文](../zh-TW/extend/launch-from-your-plugin.md)

# Open the Side Panel from Your Plugin with a Prompt

- **Main interfaces**: `useAiChatPanel`, `AiChatLauncher` (`@kwkevinchan/backstage-plugin-ai-chat-react`)
- **Code location**: `plugins/ai-chat-react/src/application/useAiChatPanel.ts#useAiChatPanel`, `plugins/ai-chat-react/src/ui/AiChatLauncher.tsx#AiChatLauncher`, `plugins/ai-chat/src/domain/panel.ts#applyLaunch`, `plugins/ai-chat/src/domain/launch.ts#launchContextOf`

The AI Chat side panel can open from any page. This page adds buttons to your plugin. The buttons open the panel, with a prompt, an entity or some references. The example is a card of a CI plugin that shows the last failed build of an entity. The card has two buttons: one asks for the cause at once, and one gives the log as a reference and lets the user write the question.

## When to Use, When Not to Use

**When to use**

- A page of your plugin has a question that users often ask, for example "why did this build fail".
- You want to give data from the page to the chat, but let the user see it before it is sent.

**When not to use**

- You want to add a source to the "add reference" menu of the input box: use a reference source. See [Let Users Reference Your Data in a Message](reference-sources.md).
- You want to send a message without an action of the user: the panel opens only after the user pushes a button. Do not call `open` when the page loads.
- You want to talk to the backend from code: use `aiChatApiRef` or the HTTP routes of the backend.

## Complete Example

The card is in the frontend package of your plugin. The `dependencies` of the package must have `@kwkevinchan/backstage-plugin-ai-chat-react`, `@backstage/catalog-model` and `@backstage/plugin-catalog-react`. Your plugin does not need to depend on `@kwkevinchan/backstage-plugin-ai-chat`.

`src/BuildFailureCard.tsx`:

```tsx
import { stringifyEntityRef } from '@backstage/catalog-model';
import { useEntity } from '@backstage/plugin-catalog-react';
import {
  AiChatLauncher,
  useAiChatPanel,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';

/** A card of a CI plugin: the last failed build of the entity. */
export function BuildFailureCard(props: { log: string; buildUrl: string }) {
  const { entity } = useEntity();
  const entityRef = stringifyEntityRef(entity);
  const { open } = useAiChatPanel();

  return (
    <section aria-label="Last failed build">
      <pre>{props.log}</pre>
      <AiChatLauncher
        entityRef={entityRef}
        prompt="Why did the last build of this service fail?"
      >
        Ask AI chat
      </AiChatLauncher>
      <button
        type="button"
        onClick={() =>
          open({
            prompt: 'Explain this build log.',
            references: [
              { kind: 'entity', entityRef },
              {
                kind: 'text',
                text: props.log,
                title: 'Build log',
                url: props.buildUrl,
              },
            ],
          })
        }
      >
        Explain the log
      </button>
    </section>
  );
}
```

Put the card on an entity page, so that `useEntity` can read the entity.

## Step-by-Step Explanation

### Two Ways

| Way              | Use                                                                                       |
| ---------------- | ----------------------------------------------------------------------------------------- |
| `AiChatLauncher` | A button. When pushed, it opens the panel with its `prompt`, `entityRef` and `references` |
| `useAiChatPanel` | A hook. It returns `isOpen`, `open` and `close`, for your own buttons or menus            |

The `children` of `AiChatLauncher` are the text of the button. The default is `Ask AI chat`. It has `aria-expanded`, with the value of whether the panel is open. `className` goes to the button.

### The Parameter of `open`

The `request` of `open(request)` is `AiChatLaunchRequest`:

| Field        | Effect                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------- |
| `prompt`     | Starts a new Session, and sends this text at once                                              |
| `entityRef`  | This entity goes with the messages of the panel, as the entity of the page that the user is on |
| `references` | References to add above the input box. The user can remove them before sending                 |

The combinations of the fields:

| What the request has      | Result                                                                                       |
| ------------------------- | -------------------------------------------------------------------------------------------- |
| Only `prompt`             | Starts a new Session, and sends at once                                                      |
| `prompt` and `references` | Starts a new Session. `prompt` goes into the input box and is not sent. The user pushes send |
| Only `entityRef`          | The panel opens, and the current Session stays. The next messages carry this entity          |
| Only `references`         | The panel opens, and the current Session stays. The references go above the input box        |
| Nothing                   | The panel opens. The current Session and the content of the last launch stay                 |

- White space before and after `prompt` is removed. If only white space is left, there is no `prompt`.
- If `entityRef` is not a valid entity ref, it is dropped.
- `entityRef` does not bind the Session to this entity. It is only page information for the messages of the panel, and it has priority over the entity of the page that the user is on.
- `references` have the same checks and limits as `onAdd` of a reference source. See [Let Users Reference Your Data in a Message](reference-sources.md).

The first button of the example gives `prompt` and `entityRef`, so it asks at once. The second button gives `references`, so the user first sees the log and the prompt, and then decides to send or not.

### When the AI Chat Plugin Is Not Installed

- `open` and `close` of `useAiChatPanel` do nothing, and `isOpen` is always `false`.
- `AiChatLauncher` shows nothing.

So your plugin can have these buttons whether or not the app has AI Chat. The second button of the example is your own button, and it still shows without AI Chat. To hide it, check whether the API exists with `useApiHolder().get(aiChatPanelApiRef)`.

### What the App Must Do

- New frontend system: the AI Chat frontend plugin supplies `app-root-element:ai-chat/panel`, and the panel is in the app automatically.
- Legacy frontend system: the app must put `<AiChatPanel />` in `AppRouter`. See [01 — Install and Connect a Model](../user-guide/01-install-and-connect.md). If it does not, `open` changes the state of the panel, but no panel shows on the screen.

## How to Test

Give a fake `aiChatPanelApiRef` with `TestApiProvider`, and check what `open` receives:

```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TestApiProvider } from '@backstage/test-utils';
import { EntityProvider } from '@backstage/plugin-catalog-react';
import {
  aiChatPanelApiRef,
  type AiChatPanelApi,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { BuildFailureCard } from './BuildFailureCard';

const entity = {
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Component',
  metadata: { name: 'payments', namespace: 'default' },
};

function renderCard(apis: Array<[typeof aiChatPanelApiRef, AiChatPanelApi]>) {
  return render(
    <TestApiProvider apis={apis}>
      <EntityProvider entity={entity}>
        <BuildFailureCard
          log="error TS2304"
          buildUrl="https://ci.example.com/builds/7"
        />
      </EntityProvider>
    </TestApiProvider>,
  );
}

it('opens the panel with a prompt and the entity', async () => {
  const panel: AiChatPanelApi = {
    isOpen: () => false,
    open: jest.fn(),
    close: jest.fn(),
    subscribe: () => () => {},
  };
  renderCard([[aiChatPanelApiRef, panel]]);
  await userEvent.click(screen.getByRole('button', { name: 'Ask AI chat' }));
  expect(panel.open).toHaveBeenCalledWith({
    prompt: 'Why did the last build of this service fail?',
    entityRef: 'component:default/payments',
  });
  await userEvent.click(
    screen.getByRole('button', { name: 'Explain the log' }),
  );
  expect(panel.open).toHaveBeenLastCalledWith({
    prompt: 'Explain this build log.',
    references: [
      { kind: 'entity', entityRef: 'component:default/payments' },
      {
        kind: 'text',
        text: 'error TS2304',
        title: 'Build log',
        url: 'https://ci.example.com/builds/7',
      },
    ],
  });
});

it('shows no launcher without the chat plugin', () => {
  renderCard([]);
  expect(screen.queryByRole('button', { name: 'Ask AI chat' })).toBeNull();
});
```

- The first test checks the `request` that each of the two buttons sends.
- The second test makes sure that `AiChatLauncher` shows nothing without AI Chat.
- Run it with `CI=true yarn test`.

## Common Mistakes

| Situation                                               | Cause and fix                                                                                          |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The button does not show                                | The app does not have the AI Chat frontend plugin. In this case, `AiChatLauncher` shows nothing        |
| After the button is pushed, no panel shows              | The app of the legacy frontend system does not have `<AiChatPanel />`                                  |
| The prompt is not sent, and stays in the input box      | The request also has `references`. This is expected: the user sees the references before sending       |
| The panel did not start a new Session                   | `prompt` is empty or only white space. With a `prompt`, the panel always starts a new Session          |
| The Session does not show in the tab of the entity page | `entityRef` does not bind the Session to the entity. It is only page information for the messages      |
| `useEntity` throws an error                             | The card is not on an entity page. Give the entity ref as a prop, or put the card only on entity pages |

## Related

- [04 — Use Chat Panel and Entity Tab](../user-guide/04-use-chat-panel-and-entity-tab.md)
- [01 — Install and Connect a Model](../user-guide/01-install-and-connect.md)
- [Public Interfaces](../public-interfaces.md)
- [Glossary](../glossary.md)
