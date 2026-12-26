/*
 * Copyright 2026 The backstage-plugin-ai-chat Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * A scripted OpenAI-compatible server for development, tests and the smoke
 * test, so that nothing needs an API key. It answers
 * `POST /v1/chat/completions` (streamed or not) with fixed behavior that
 * depends on the last message of the conversation (a trailing user
 * message that starts with the step-context notice is ignored, so the
 * script still follows the question or the last tool result):
 *
 *   user: "list ..."          -> calls the tool that ends in `list-services`
 *   user: "restart <name>"    -> calls the tool that ends in `restart-service`
 *   user: "restart both"      -> calls `restart-service` for two services in one answer
 *   user: "slow restart <n>"  -> calls the tool that ends in `restart-service-slowly`
 *   user: "where ..."         -> says what the model was told about the page of the user
 *   user: "refs ..."          -> repeats the references that the user added to the message
 *   user: "story"             -> a long text that arrives word by word
 *   user: "think"             -> reasoning (`reasoning_content`) that arrives word by word,
 *                                then a short answer
 *   user: "think list"        -> the same reasoning, then calls `list-services`
 *   user: "catalog ..."       -> calls the tool that ends in `query-catalog-entities`
 *   user: "loop ..."          -> calls `list-services` again after every result
 *   user: "plan ..."          -> calls `update_plan` with a plan of three steps, then says
 *                                that the plan is written
 *   user: "hold [n]"          -> a text that arrives word by word for n seconds (default 5),
 *                                then lists the user messages it was given, so a test has
 *                                time to add a message while the model is still answering
 *   user: "fail"              -> after 3 seconds, an HTTP 500 (the model call fails)
 *   user: "flaky"             -> the first request fails with HTTP 503; the next one succeeds
 *   user: "also <text>"       -> says that it got the addition
 *   user with images          -> says how many images it got and their types and sizes
 *   tool result               -> a sentence that repeats part of the result
 *   tool result of a refusal  -> says that nothing was done
 *   a title request           -> a short title taken from the "User:" line
 *                                (the system prompt starts with
 *                                "Write a title for the conversation")
 *   anything else             -> a short help text
 *
 * Usage:
 *   node scripts/fake-llm.mjs            # listens on FAKE_LLM_PORT (default 4010)
 */

import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const REASONING = [
  'The user wants to see how I think before I answer.',
  'I have the actions of Backstage, but this question needs none of them.',
  'I keep the answer short and say that the reasoning is shown above it.',
].join('\n');

const STORY = Array.from({ length: 60 }, (_, i) => `word${i + 1}`).join(' ');

/** Odd "flaky" requests fail; the next one answers. */
let flakySeen = 0;
/** Odd "fail-once" requests fail with HTTP 400 (not auto-retried); the next one answers. */
let failOnceSeen = 0;

/** Tool output as a fenced JSON block, laid out when it parses. */
function jsonBlock(content) {
  let body = content;
  try {
    body = JSON.stringify(JSON.parse(content), null, 2);
  } catch {
    // Output cut to the limit is no JSON; show it as it is.
  }
  return ['```json', body, '```'].join('\n');
}

const WIDE_TABLE = [
  'Every service with its owner, links and notes:',
  '',
  '| Service | Owner | Tier | Region | Status | Restarts | Dashboard | Notes |',
  '| --- | --- | --- | --- | --- | ---: | --- | --- |',
  '| payments | team-payments | 1 | eu-west-1 | running | 0 | https://dashboards.example.test/d/payments-overview/payments-service-latency-and-errors?orgId=1&refresh=30s&from=now-24h&to=now | Handlesallcardandbanktransfersettlementsforeverymarketandmustneverbeoutoflonger_than_five_minutes_during_business_hours |',
  '| search | team-search | 2 | us-east-1 | running | 0 | https://dashboards.example.test/d/search-overview/search-service-query-latency?orgId=1 | Rebuilds its index every night at two o clock, which takes about forty minutes on a normal day. |',
  '| billing | team-billing | 2 | ap-southeast-2 | running | 0 | https://dashboards.example.test/d/billing-overview/billing?orgId=1 | Short note. |',
].join('\n');

const TABLE = [
  'The services and their restarts:',
  '',
  '| Service | Status | Restarts |',
  '| --- | --- | ---: |',
  '| payments | running | 0 |',
  '| search | running | 0 |',
  '| billing | running | 0 |',
].join('\n');

/**
 * A message of the user may start with a part that the chat adds before the
 * text: one line that says where the user is ("The user is on ..."), and the
 * references the user added ("The user added these references ..."). An empty
 * line ends that part.
 */
function splitContext(content) {
  if (!/^The user (is on|added these references)/.test(content)) {
    return { context: undefined, references: undefined, text: content };
  }
  const firstBlank = content.indexOf('\n\n');
  if (firstBlank === -1) {
    return { context: undefined, references: undefined, text: content };
  }
  let searchFrom = 0;
  const openTag = '\n<current_page_snapshot>\n';
  const closeTag = '\n</current_page_snapshot>';
  const snapshotStart = content.indexOf(openTag);
  if (snapshotStart !== -1 && snapshotStart < firstBlank) {
    const snapshotEnd = content.indexOf(
      closeTag,
      snapshotStart + openTag.length,
    );
    if (snapshotEnd !== -1) {
      searchFrom = snapshotEnd + closeTag.length;
    }
  }
  const end = content.indexOf('\n\n', searchFrom);
  if (end === -1) {
    return { context: undefined, references: undefined, text: content };
  }
  const header = content.slice(0, end);
  const firstBreak = header.indexOf('\n');
  const firstLine = firstBreak === -1 ? header : header.slice(0, firstBreak);
  const context = firstLine.startsWith('The user is on ')
    ? firstLine
    : undefined;
  const refsMarker = 'The user added these references';
  const refsStart = header.startsWith(refsMarker)
    ? 0
    : header.indexOf(`\n${refsMarker}`, searchFrom > 0 ? searchFrom : 0);
  const references =
    refsStart === -1 ? undefined : header.slice(refsStart).trim();
  return {
    context,
    references: references && references.length > 0 ? references : undefined,
    text: content.slice(end + 2),
  };
}

/**
 * The text of the content of a message: the string, or the text parts of a
 * content array (a message with images has one).
 */
function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(part => part?.type === 'text')
    .map(part => part.text)
    .join('\n');
}

/** The images of a content array: the media type and the bytes of each data URL. */
function imagesOf(content) {
  if (!Array.isArray(content)) return [];
  return content
    .filter(part => part?.type === 'image_url')
    .map(part => {
      const match = /^data:([^;,]+);base64,(.*)$/s.exec(part.image_url?.url);
      return match
        ? { mediaType: match[1], bytes: Buffer.from(match[2], 'base64').length }
        : { mediaType: 'unknown', bytes: 0 };
    });
}

function findTool(tools, suffix) {
  return (tools ?? []).find(t => t.function?.name?.endsWith(suffix))?.function
    ?.name;
}

/**
 * Finds a tool id in the system prompt's on-demand tool directory whose id
 * ends with `suffix`. Handles level-1 (`- source:name: ...`) and level-2
 * (`source: name1, name2 (hint)`) directory lines.
 */
const TOOL_DIRECTORY_HEADER = 'Tools you can use on demand.';

function findDirectoryToolId(systemText, suffix) {
  if (!systemText) return undefined;
  const dirStart = systemText.indexOf(TOOL_DIRECTORY_HEADER);
  if (dirStart < 0) return undefined;
  const lines = systemText.slice(dirStart).split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('Available skills')) break;
    const bullet = /^- ([^\s:]+(?::[^\s:]+)*?)(?::\s|$)/.exec(line);
    if (bullet && bullet[1].endsWith(suffix)) {
      return bullet[1];
    }
    const grouped = /^([A-Za-z0-9_.:/-]+)(?:\s+\([^)]*\))?:\s+(.+)$/.exec(line);
    if (grouped && !line.startsWith('- ')) {
      const source = grouped[1];
      const names = grouped[2]
        .split(',')
        .map(part =>
          part
            .trim()
            .replace(/\s+\([^)]*\)$/, '')
            .trim(),
        )
        .filter(Boolean);
      for (const shortName of names) {
        const candidate = shortName.includes(':')
          ? shortName
          : `${source}:${shortName}`;
        if (candidate.endsWith(suffix)) return candidate;
      }
    }
  }
  return undefined;
}

/** First line of the trailing context message the harness appends. */
const TRAILING_CONTEXT_NOTICE =
  'Context for this step, placed after the conversation so the earlier messages stay unchanged:';

function isTrailingContextMessage(message) {
  return (
    message?.role === 'user' &&
    contentText(message.content).startsWith(TRAILING_CONTEXT_NOTICE)
  );
}

/** Messages without the trailing step-context user message, if one is present. */
function withoutTrailingContext(messages) {
  return messages.filter(message => !isTrailingContextMessage(message));
}

/** The user messages of a request, without the line about the page. */
function userTexts(messages) {
  return withoutTrailingContext(messages)
    .filter(m => m.role === 'user')
    .map(m => splitContext(contentText(m.content)).text);
}

/**
 * The scripted reply for a request body: `{ text }` or `{ calls }`. A reply
 * may also have `wordDelayMs` (the pause between words), `failAfterMs` (an
 * HTTP 500 after that time, instead of a reply), and `status` (an immediate
 * HTTP error, instead of a reply).
 */
export function scriptedReply(body) {
  const messages = body.messages ?? [];
  const system = messages.find(message => message.role === 'system');
  const systemText = contentText(system?.content);
  if (systemText.startsWith('Write a title for the conversation')) {
    const user = messages.find(message => message.role === 'user');
    const source = /^User:\s*(.*)$/m.exec(contentText(user?.content));
    const title = (source?.[1] ?? '').trim().slice(0, 80);
    return { text: title.length > 0 ? title : 'Conversation' };
  }
  const cleanMessages = withoutTrailingContext(messages);
  const last = cleanMessages.at(-1);
  const tools = body.tools ?? [];

  const callWith = (allowLoadTools, suffix, ...argsList) => {
    const name = findTool(tools, suffix);
    if (name) {
      return {
        calls: argsList.map(args => ({
          name,
          arguments: JSON.stringify(args),
        })),
      };
    }
    if (allowLoadTools) {
      const loadToolsName = findTool(tools, 'load_tools');
      const dirToolId = findDirectoryToolId(systemText, suffix);
      if (loadToolsName && dirToolId) {
        return {
          calls: [
            {
              name: loadToolsName,
              arguments: JSON.stringify({ ids: [dirToolId] }),
            },
          ],
        };
      }
    }
    return { text: `The tool ${suffix} is not available.` };
  };

  const dispatchUserText = (
    text,
    { context, references, images, allowLoadTools, afterSkill },
  ) => {
    const call = (suffix, ...argsList) =>
      callWith(allowLoadTools, suffix, ...argsList);
    if (images.length > 0) {
      const list = images
        .map(i => `${i.mediaType} ${i.bytes} bytes`)
        .join(', ');
      return { text: `I can see ${images.length} image(s): ${list}.` };
    }
    if (/^where/i.test(text)) {
      return {
        text: context
          ? `You asked where you are. ${context}`
          : 'I do not know where you are.',
      };
    }
    if (/^refs/i.test(text)) {
      return {
        text: references
          ? `You added references.\n\n${'```'}\n${references}\n${'```'}\n`
          : 'You added no references.',
      };
    }
    const skillMatch = /^skill\s+([\w-]+)(?:\s+(.+))?$/is.exec(text);
    if (skillMatch) {
      if (!afterSkill) {
        return callWith(false, 'load_skill', { id: skillMatch[1] });
      }
      const followUp = skillMatch[2]?.trim();
      if (followUp) {
        return dispatchUserText(followUp, {
          context,
          references,
          images: [],
          allowLoadTools,
          afterSkill: true,
        });
      }
      return { text: `Loaded skill ${skillMatch[1]}.` };
    }
    if (/^list/i.test(text)) return call('list-services', {});
    if (/^restart both/i.test(text)) {
      return call('restart-service', { name: 'search' }, { name: 'billing' });
    }
    const slow = /^slow restart\s+([\w-]+)/i.exec(text);
    if (slow) return call('restart-service-slowly', { name: slow[1] });
    const restart = /^restart\s+([\w-]+)/i.exec(text);
    if (restart) return call('restart-service', { name: restart[1] });
    if (/^story/i.test(text)) return { text: STORY };
    const think = /^think\b\s*(.*)$/is.exec(text);
    if (think) {
      if (/^list/i.test(think[1])) {
        return { reasoning: REASONING, ...call('list-services', {}) };
      }
      return {
        reasoning: REASONING,
        text: 'I thought about it first. Open "Reasoning" above to read how.',
      };
    }
    if (/^wide table/i.test(text)) return { text: WIDE_TABLE };
    if (/^table/i.test(text)) return { text: TABLE };
    const hold = /^hold(?:\s+(\d+))?/i.exec(text);
    if (hold) {
      const seconds = Number(hold[1] ?? 5);
      const words = Array.from(
        { length: seconds * 10 },
        (_, i) => `held${i + 1}`,
      );
      return {
        text: `${words.join(' ')} [saw: ${userTexts(messages).join(' | ')}]`,
        wordDelayMs: 100,
      };
    }
    if (/^flaky\b/i.test(text)) {
      flakySeen += 1;
      if (flakySeen % 2 === 1) return { status: 503 };
      return { text: 'Recovered after a gateway error.' };
    }
    if (/^fail-once\b/i.test(text)) {
      failOnceSeen += 1;
      if (failOnceSeen % 2 === 1) return { status: 400 };
      return { text: 'Recovered on retry.' };
    }
    if (/^cutoff\b/i.test(text)) {
      return {
        text: 'The configuration is split into three parts. The first part controls limits, the second part',
        finishReason: 'length',
      };
    }
    if (/^fail/i.test(text)) return { failAfterMs: 3000 };
    const also = /^also\s+(.*)$/is.exec(text);
    if (also) return { text: `Got your addition: ${also[1]}` };
    if (/^catalog/i.test(text))
      return call('query-catalog-entities', { limit: 3 });
    if (/^loop/i.test(text)) return call('list-services', {});
    if (/^plan/i.test(text)) {
      return callWith(false, 'update_plan', {
        items: [
          { text: 'Find the service in the catalog', status: 'completed' },
          { text: 'Read its recent restarts', status: 'in_progress' },
          { text: 'Restart it if it is stuck', status: 'pending' },
        ],
      });
    }
    return {
      text: 'I can **list** the services, **restart** a service by name, or read the **catalog**. Try: `list services` or `restart payments`.',
    };
  };

  if (last?.role === 'tool') {
    const content = String(last.content ?? '');
    if (content.includes('"status":"denied"')) {
      return {
        text: 'Understood. I did not run that action, so nothing changed.',
      };
    }
    if (content.startsWith('The user sent a new message')) {
      return { text: 'That action did not run.' };
    }
    if (content.startsWith('Error:')) {
      return { text: `The action failed. ${content.slice(0, 200)}` };
    }
    const asked = [...messages]
      .reverse()
      .find(m => m.role === 'assistant')
      ?.tool_calls?.map(c => c.function?.name);
    if (asked?.some(name => name?.endsWith('update_plan'))) {
      return { text: 'The plan is written. I start with the first open step.' };
    }
    const lastUser = [...cleanMessages].reverse().find(m => m.role === 'user');
    const lastUserParsed = splitContext(contentText(lastUser?.content));
    const isOkResult = content.includes('"status":"ok"');
    if (isOkResult && asked?.some(name => name?.endsWith('load_tools'))) {
      const alreadyLoadedSkill = messages.some(
        m =>
          m.role === 'assistant' &&
          m.tool_calls?.some(c => c.function?.name?.endsWith('load_skill')),
      );
      return dispatchUserText(lastUserParsed.text, {
        ...lastUserParsed,
        images: [],
        allowLoadTools: false,
        afterSkill: alreadyLoadedSkill,
      });
    }
    if (isOkResult && asked?.some(name => name?.endsWith('load_skill'))) {
      return dispatchUserText(lastUserParsed.text, {
        ...lastUserParsed,
        images: [],
        allowLoadTools: true,
        afterSkill: true,
      });
    }
    if (/^loop/i.test(lastUserParsed.text)) {
      return callWith(true, 'list-services', {});
    }
    return {
      text: `Here is the result of the action:\n\n${jsonBlock(content)}`,
    };
  }

  const { context, references, text } = splitContext(
    contentText(last?.content),
  );
  const images = imagesOf(last?.content);
  return dispatchUserText(text, {
    context,
    references,
    images,
    allowLoadTools: true,
    afterSkill: false,
  });
}

function chunk(delta, finish = null) {
  return {
    id: 'chatcmpl-fake',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'fake',
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
}

async function handle(req, res) {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200).end('ok');
    return;
  }
  if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
    res.writeHead(404).end();
    return;
  }
  let raw = '';
  for await (const part of req) raw += part;
  const body = JSON.parse(raw || '{}');
  const reply = scriptedReply(body);

  if (reply.status) {
    res.writeHead(reply.status, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({ error: { message: 'The scripted model failed.' } }),
    );
    return;
  }

  if (reply.failAfterMs) {
    await wait(reply.failAfterMs);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({ error: { message: 'The scripted model failed.' } }),
    );
    return;
  }

  if (body.stream === false) {
    const message = reply.calls
      ? {
          role: 'assistant',
          content: null,
          tool_calls: reply.calls.map((call, index) => ({
            id: `call_fake_${index + 1}`,
            type: 'function',
            function: call,
          })),
        }
      : { role: 'assistant', content: reply.text };
    if (reply.reasoning) message.reasoning_content = reply.reasoning;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ index: 0, message }] }));
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
  });
  const send = data => res.write(`data: ${JSON.stringify(data)}\n\n`);
  send(chunk({ role: 'assistant', content: '' }));
  if (reply.reasoning) {
    for (const word of reply.reasoning.split(/(?<=[ \n])/)) {
      send(chunk({ reasoning_content: word }));
      await wait(25);
    }
  }
  if (reply.calls) {
    for (const [index, call] of reply.calls.entries()) {
      const id = `call_${Math.random().toString(36).slice(2, 10)}`;
      send(
        chunk({
          tool_calls: [
            {
              index,
              id,
              type: 'function',
              function: { name: call.name, arguments: '' },
            },
          ],
        }),
      );
      const half = Math.ceil(call.arguments.length / 2);
      for (const piece of [
        call.arguments.slice(0, half),
        call.arguments.slice(half),
      ]) {
        send(
          chunk({ tool_calls: [{ index, function: { arguments: piece } }] }),
        );
      }
    }
    send(chunk({}, 'tool_calls'));
  } else {
    for (const word of reply.text.split(/(?<= )/)) {
      send(chunk({ content: word }));
      await wait(reply.wordDelayMs ?? (reply.text === STORY ? 40 : 25));
    }
    send(chunk({}, reply.finishReason ?? 'stop'));
  }
  res.write('data: [DONE]\n\n');
  res.end();
}

export function startFakeLlm(port = 4010) {
  const server = createServer((req, res) => {
    handle(req, res).catch(error => {
      res.writeHead(500).end(String(error));
    });
  });
  return new Promise(resolve => {
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.FAKE_LLM_PORT ?? 4010);
  await startFakeLlm(port);
  console.log(`Fake LLM listening on http://127.0.0.1:${port}/v1`);
}
