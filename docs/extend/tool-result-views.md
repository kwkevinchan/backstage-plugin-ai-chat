English | [繁體中文](../zh-TW/extend/tool-result-views.md)

# Draw a Custom Card for a Tool Result

- **Main interfaces**: `AiChatToolResultBlueprint` (`@kwkevinchan/backstage-plugin-ai-chat-react/alpha`), `createAiChatToolResultsApi` (`@kwkevinchan/backstage-plugin-ai-chat`)
- **Code location**: `plugins/ai-chat-react/src/toolResults.ts#AiChatToolResultProps`, `plugins/ai-chat/src/application/toolResultsApi.ts#createAiChatToolResultsApi`, `plugins/ai-chat/src/ui/ToolResult.tsx#ToolResult`

After the model calls a tool, the chat screen shows a tool call row with a title, a status and the tool id. When you expand the row, you see the input and the output. A call that needs approval shows as an approval card. This page adds a result component for one Backstage action. The result component shows below the row or the approval card, and shows the output with the screens of your plugin. The example draws a table of deployments for `deployments:list-deployments`.

## When to Use, When Not to Use

**When to use**

- Your plugin supplies a Backstage action, and its output has a fixed structure. A table, links or status labels are easier to read than JSON.
- You want to show data in the chat with the same screens as the pages of your plugin.

**When not to use**

- The output is a short text: the user sees it when they expand the tool call row.
- The tool is a dispatch action of a long task: use `asyncTaskToolResultBlueprints` or `asyncTaskToolResults` to show a progress card. See [10 — Hand Long Tasks to Temporal or A2A](../user-guide/10-async-tasks.md).
- You want to write from the card, for example to redeploy: a result component only shows what already happened. For a write, make another action that the model calls, under the tool policy and approvals.

## Complete Example

The result component is in the frontend package of your plugin. The `dependencies` of the package must have `@kwkevinchan/backstage-plugin-ai-chat-react`.

`src/DeploymentsResult.tsx`:

```tsx
import {
  AiChatSafeLink,
  type AiChatToolResult,
  type AiChatToolResultProps,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';

type Deployment = {
  service: string;
  version: string;
  environment: string;
  url?: unknown;
};

// The output comes from the action and the model: check every field.
function deploymentsOf(output: unknown): Deployment[] | undefined {
  const list = (output as { deployments?: unknown } | null)?.deployments;
  if (!Array.isArray(list)) return undefined;
  const valid = list.every(
    item =>
      typeof item?.service === 'string' &&
      typeof item?.version === 'string' &&
      typeof item?.environment === 'string',
  );
  return valid ? (list as Deployment[]) : undefined;
}

function DeploymentsTable(props: AiChatToolResultProps) {
  if (props.status !== 'complete') return null;
  const deployments = deploymentsOf(props.output);
  if (!deployments) return null;
  return (
    <table aria-label="Deployments">
      <thead>
        <tr>
          <th>Service</th>
          <th>Version</th>
          <th>Environment</th>
        </tr>
      </thead>
      <tbody>
        {deployments.map(item => (
          <tr key={`${item.service}-${item.environment}`}>
            <td>
              <AiChatSafeLink href={item.url}>{item.service}</AiChatSafeLink>
            </td>
            <td>{item.version}</td>
            <td>{item.environment}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export const deploymentsResult: AiChatToolResult = {
  actionId: 'deployments:list-deployments',
  component: DeploymentsTable,
};
```

### New Frontend System

`src/alpha.tsx`:

```tsx
import { createFrontendPlugin } from '@backstage/frontend-plugin-api';
import { AiChatToolResultBlueprint } from '@kwkevinchan/backstage-plugin-ai-chat-react/alpha';
import { deploymentsResult } from './DeploymentsResult';

export const listDeploymentsResult = AiChatToolResultBlueprint.make({
  name: 'list-deployments',
  params: deploymentsResult,
});

export default createFrontendPlugin({
  pluginId: 'deployments',
  extensions: [listDeploymentsResult],
});
```

Add this plugin to the `features` of the app, or let the app discover it. The AI Chat frontend plugin must also be installed.

### Legacy Frontend System

In `packages/app/src/apis.ts` of the app (or where you keep the API factories):

```ts
import { createApiFactory } from '@backstage/core-plugin-api';
import { createAiChatToolResultsApi } from '@kwkevinchan/backstage-plugin-ai-chat';
import { aiChatToolResultsApiRef } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { deploymentsResult } from './DeploymentsResult';

export const toolResultsApi = createApiFactory({
  api: aiChatToolResultsApiRef,
  deps: {},
  factory: () => createAiChatToolResultsApi([deploymentsResult]),
});
```

Put `toolResultsApi` in the `apis` of `createApp`.

## Step-by-Step Explanation

### Which Tool It Matches

- `actionId` is the tool id. The id of a Backstage action is `<plugin id>:<action name>`, the same as you write in `aiChat.toolsets.<id>.actions`.
- One `actionId` uses one component. If the same `actionId` is registered two times, the first registration is used. The later one is not used, and the browser console shows a warning.
- The tools of the chat itself, `update_plan` and `load_skill`, have their own views. A component registered for them is not used, and the console shows a warning.

### What the Component Receives

`AiChatToolResultProps`:

| Field       | Content                                                                                                                                                   |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `actionId`  | The tool id                                                                                                                                               |
| `input`     | The input that the model gave                                                                                                                             |
| `status`    | `running`, `complete`, `failed`, `denied` or `unknown`                                                                                                    |
| `output`    | Set only for `complete`: the output of the action                                                                                                         |
| `errorText` | Set only for `failed` and `unknown`                                                                                                                       |
| `readOnly`  | `true` for an expired Session and for a Session that someone shared. The component shows only the data that it received, and sends no requests of its own |

Where the status comes from:

| Status of the tool call                     | `status`     |
| ------------------------------------------- | ------------ |
| Allowed, running                            | `running`    |
| Done                                        | `complete`   |
| Failed                                      | `failed`     |
| Rejected by the user, blocked by the policy | `denied`     |
| Result not known                            | `unknown`    |
| Waiting for approval, not run               | No component |

### Check the Output

The type of `output` is `unknown`. It comes from the action, but the backend processes it:

- If the output is longer than the limit of the backend, it becomes `{ text, originalLength }`: the first part of the JSON and the full length.
- A field that the administrator hides becomes the string `[redacted]`.

So the component must check each field. In the example, `deploymentsOf` returns `undefined` when the structure is wrong, and the component shows nothing. When the user expands the tool call row, the original output is still there.

### Links

- Use `AiChatSafeLink` to show URLs from the output. It makes links only for `http:`, `https:` and `mailto:`. Other URLs, for example `javascript:`, show as plain text.
- Links open in a new tab.

### When the Component Fails

- If the component throws an error, the chat screen does not break. This component is not shown, the tool call row shows as usual, and the console shows a warning.
- When the status changes, for example from `running` to `complete`, the screen tries this component again.

### Registration

- New frontend system: `AiChatToolResultBlueprint.make` makes an extension that attaches to the `toolResults` input of `api:ai-chat/tool-results`. `name` is the name of this extension.
- Legacy frontend system: `createAiChatToolResultsApi` makes the result component API, which replaces the default of `aiChatToolResultsApiRef`. An app has only one factory, so the result components of all plugins go in the same list.

## How to Test

Render `component` directly. You do not need the chat screen:

```tsx
import { render, screen } from '@testing-library/react';
import { createExtensionTester } from '@backstage/frontend-test-utils';
import { AiChatToolResultBlueprint } from '@kwkevinchan/backstage-plugin-ai-chat-react/alpha';
import { deploymentsResult } from './DeploymentsResult';
import { listDeploymentsResult } from './deploymentsAlpha';

const Result = deploymentsResult.component;

it('shows the deployments of a complete call', () => {
  render(
    <Result
      actionId="deployments:list-deployments"
      input={{}}
      status="complete"
      output={{
        deployments: [
          {
            service: 'payments',
            version: '1.4.2',
            environment: 'production',
            url: 'javascript:alert(1)',
          },
        ],
      }}
    />,
  );
  expect(screen.getByRole('table', { name: 'Deployments' })).toBeTruthy();
  expect(screen.getByText('1.4.2')).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
});

it('shows nothing for a running call or an output it does not know', () => {
  const { container, rerender } = render(
    <Result
      actionId="deployments:list-deployments"
      input={{}}
      status="running"
    />,
  );
  expect(container.innerHTML).toBe('');
  rerender(
    <Result
      actionId="deployments:list-deployments"
      input={{}}
      status="complete"
      output={{ text: '{"deployments":[', originalLength: 90000 }}
    />,
  );
  expect(container.innerHTML).toBe('');
});

it('gives the result to the chat through the blueprint', () => {
  const tester = createExtensionTester(listDeploymentsResult);
  expect(tester.get(AiChatToolResultBlueprint.dataRefs.toolResult)).toEqual(
    deploymentsResult,
  );
});
```

- The first test makes sure that the table shows, and that the unsafe URL does not become a link.
- The second test makes sure that a running call and a cut output show no component.
- The third test uses `createExtensionTester` from `@backstage/frontend-test-utils` to make sure that the blueprint gives the same result to the chat.
- Run it with `CI=true yarn test`.

## Common Mistakes

| Situation                                                        | Cause and fix                                                                                                                                                           |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The card does not show                                           | The `actionId` is not the tool id, the plugin is not in the app, or the call is still waiting for approval. Look for warnings that start with `ai-chat:` in the console |
| The console shows `is registered already`                        | Two plugins register a component for the same `actionId`. Keep only one                                                                                                 |
| The console shows `the result component for ... failed`          | The component threw an error. Usually it did not check the structure of `output`                                                                                        |
| The card disappears when the output is long                      | The output was cut to `{ text, originalLength }`. Handle this shape in the component, or let the action return a shorter output                                         |
| In the legacy frontend system, only the cards of one plugin show | The app has two factories for `aiChatToolResultsApiRef`. Make one list                                                                                                  |
| In a shared Session, the requests of the component fail          | Check `readOnly`. When it is `true`, send no requests                                                                                                                   |

## Related

- [03 — Add Backstage Actions as Toolsets](../user-guide/03-add-backstage-actions.md)
- [15 — Use the Chat](../user-guide/15-use-chat.md)
- [Public Interfaces](../public-interfaces.md)
- [Glossary](../glossary.md)
