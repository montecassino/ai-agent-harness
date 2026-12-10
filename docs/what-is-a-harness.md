# What is a harness?

> The model only **proposes**. The harness **decides and executes**. Everything below is that one sentence, in depth.

## The shortest answer

A harness is all the code around a model that turns a sentence into an action, and then takes the blame for it.

The model is a text function. You send it a conversation and it writes back text plus, maybe, a few
tool calls — requests like "read `notes.txt`" written as data. It cannot open a file, start a program, look
at the clock, count its own steps, or stop itself. It has no memory except the messages you send it again.

The harness is the code that does all of that. It talks to the model, offers it a menu of tools, checks every
request, runs the ones that pass, feeds the results back, and stops the run when a limit is reached.

| | Model | Harness |
|---|---|---|
| Can write a tool call | yes | — |
| Can open a file, run a program | no | yes, inside the workspace and the menu |
| Knows the clock, the step count, the budget | no | yes, and it owns them |
| Decides whether a request may run | no | yes, in code, not in a prompt |
| Stops the run | no | yes: the signal, the deadline, the budget |

This repository is a whole harness in about 500 lines of TypeScript, with no runtime dependencies:

```
src/core/types.ts      58 lines   the contracts every layer agrees on
src/core/agent.ts     134 lines   the loop and the three limits
src/core/registry.ts   33 lines   tool names, checked at startup
src/core/validate.ts   60 lines   JSON Schema checks for model arguments
src/tools/workspace.ts 134 lines   the fenced folder: reads and writes
src/tools/command.ts    71 lines   a menu of commands, never a shell
src/config.ts          27 lines   settings from .env, checked at startup
src/models/fake.ts     19 lines   one adapter, the same shape as any provider
src/demo*.ts          123 lines   the only files that wire everything together
```

## For a child: say this out loud

A model is a person in a glass box. The box has a small hole in it, and the person can only pass notes out.

The harness is everything else: your hands, your eyes, the seatbelt, the brakes, and a notebook.

The notes can say "open the cupboard", but the hands are yours. You decide which cupboard, if it is your
cupboard, whether the note is written correctly, and you stop when you have done enough work.

**The sentence to repeat before every lesson:** the model proposes, your code decides.

## Why a model alone cannot do the job

Five gaps, and each one is a hole a real agent falls into:

1. **It writes, it does not act.** A file is bytes on a disk, not a sentence in a reply. Something must do
   the reading, and that something is your code.
2. **Its output is untrusted.** A tool name may be invented, an argument may be a string where a number belongs,
   a path may point at `../.env`. Prompts cannot enforce this; only a check in code can.
3. **It never stops.** One model turn can ask for five tool calls, ten turns can ask for fifty. Without a
   budget, a loop runs until the bill or the disk runs out.
4. **It has no sense of time.** A tool can hang forever. A person can press stop and nothing listens.
5. **It forgets.** A model only knows the messages you send in this call. A long run needs the conversation,
   trimmed, kept and sent again.

Each gap is one job of the harness. That is the whole design:

| Job | Without it | Where it lives |
|---|---|---|
| Talk to the model | nothing happens | `src/core/types.ts` (`Model`), `src/models/` |
| Offer a menu of tools | the model invents names | `src/core/registry.ts` |
| Check every call | bad arguments reach your code | `src/core/validate.ts` |
| Run it safely | the model reads anything on your disk | `src/tools/workspace.ts`, `src/tools/command.ts` |
| Stop it | the loop never ends | `src/core/agent.ts`, `src/config.ts` |

## The loop, with the code

`src/core/agent.ts` is the whole idea in one function. The shape, without the comments:

```ts
for (let step = 0; step < maxSteps; step++) {
  if (signal.aborted) return halted(step);
  const response = await model.generate({ messages: [...messages], tools: definitions, signal });
  const calls = response.toolCalls ?? [];
  messages.push({ role: 'assistant', content: response.content, ...(calls.length ? { toolCalls: calls } : {}) });
  if (!calls.length) return { ...stop('completed', step + 1), answer: response.content };
  if ((maxToolCallsPerTurn !== undefined && calls.length > maxToolCallsPerTurn)
      || calls.length > maxToolCalls - toolCalls) {
    return stop('tool_limit', step + 1);
  }
  for (const call of calls) {
    toolCalls++;
    const tool = registry.get(call.name);
    if (!tool) { messages.push({ role: 'tool', callId: call.id, content: `Unknown tool: ${call.name}`, isError: true }); continue; }
    const problems = validate(call.arguments, tool.parameters);
    if (problems.length) { messages.push({ role: 'tool', callId: call.id, content: `Invalid arguments: ${problems.join('; ')}`, isError: true }); continue; }
    try {
      const result = await tool.execute(call.arguments, signal);
      messages.push({ role: 'tool', callId: call.id, content: JSON.stringify(result) ?? 'null', isError: false });
    } catch (error) {
      messages.push({ role: 'tool', callId: call.id, content: `${error}`, isError: true });
    }
  }
}
return stop('step_limit', maxSteps);
```

Read that top to bottom and you have read the harness. Four decisions in it are worth the class's time:

1. **A copy of the messages goes out** (`messages: [...messages]`): the model cannot edit your history.
2. **No tool call means done** (`if (!calls.length)`): the exit door is the model's own silence, not a keyword.
3. **The whole batch is weighed first** (`calls.length > maxToolCalls - toolCalls`): a run never stops halfway
   through its work with some calls done and some not.
4. **A failed tool is data, not a crash**: the error goes back as a tool message (`isError: true`), so the model
   reads it on the next turn and can try a different way.

Run `npm run demo` and you see exactly this, in three model turns:

```
user       "Add 2 and 3"
assistant  [{"id":"call-1","name":"add","arguments":{"a":"2","b":3}}]
tool       "Invalid arguments: $.a: expected number"
assistant  [{"id":"call-2","name":"add","arguments":{"a":2,"b":3}}]
tool       "5"
assistant  "The result is 5."
completed in 3 steps
```

## The pieces, file by file

### 1. `src/core/types.ts` — the contract, and two ideas

`core/` imports nothing. It knows no provider and no file system. Two types carry the whole course:

```ts
/** A tool request written by the model. It is only a request: nothing has run yet. */
export type ToolCall = { id: string; name: string; arguments: unknown };

/** What the MODEL sees about a tool: the menu. */
export interface ToolDefinition { name: string; description: string; parameters: Record<string, unknown>; }

/** What the HARNESS keeps: the menu entry + the real code (the kitchen). */
export interface Tool extends ToolDefinition {
  execute(argumentsValue: unknown, signal: AbortSignal): Promise<unknown>;
}
```

`ToolCall.arguments` is `unknown` on purpose: it is written by the model, so it is untrusted until
`validate()` says otherwise. A `ToolDefinition` is a `Tool` with `execute` removed, so the model is never
sent the code it might call (`src/core/registry.ts:24`).

### 2. `src/core/registry.ts` — names checked once, at startup

```ts
const NAME = /^[a-zA-Z][a-zA-Z0-9_-]*$/;

constructor(tools: readonly Tool[]) {
  for (const tool of tools) {
    if (!NAME.test(tool.name)) throw new Error(`Invalid tool name: ${tool.name}`);
    if (this.tools.has(tool.name)) throw new Error(`Duplicate tool name: ${tool.name}`);
    this.tools.set(tool.name, tool);
  }
}

definitions(): ToolDefinition[] {
  return [...this.tools.values()].map(({ name, description, parameters }) => ({ name, description, parameters }));
}
```

A bad menu fails before the first prompt, not in the middle of a run. `definitions()` is the menu:
names, descriptions and schemas only, never `execute`.

### 3. `src/core/validate.ts` — the arguments are untrusted

The validator is a deliberately small part of JSON Schema: `type`, `properties`, `required`,
`additionalProperties: false`, `items`, `enum`. An error carries the path to the problem, so the model
knows exactly what to fix:

```ts
export function validate(value: unknown, schema: Schema, path = '$'): string[] {
  const type = schema.type;
  if (typeof type !== 'string') return [`${path}: schema must declare a type`];
  if (!matchesType(value, type)) return [`${path}: expected ${type}`];
  const errors: string[] = [];
  ...
  for (const [key, item] of Object.entries(obj)) {
    if (Object.hasOwn(props, key)) errors.push(...validate(item, props[key]!, `${path}.${key}`));
    else if (schema.additionalProperties === false) errors.push(`${path}.${key}: unexpected property`);
  }
  return errors;
}
```

Two calls of `add` in `src/demo.ts` show why this matters: the first sends `"2"` as text and reads
`$.a: expected number`; the second sends `2` and runs. Nothing in the tool changed; the harness refused a
bad request and the model repaired it.

### 4. `src/tools/workspace.ts` — the fence, checked twice

```ts
/** Check 1, on paper: relative, and still inside the root. */
private lexical(path: string): string {
  if (!path || isAbsolute(path)) throw new Error('Expected a relative workspace path');
  const full = resolve(this.root, path);
  const rel = relative(this.root, full);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error('Path is outside the workspace or is its root');
  }
  return full;
}
```

Check 2 is on disk: every part of the path is `lstat`ed, and a symbolic link anywhere refuses the call
(`src/tools/workspace.ts:78`). The file itself opens with `O_NOFOLLOW`, so the last step cannot be a
shortcut either. A read and a write are capped at one megabyte, counted in bytes, before the file is opened.

The lesson is the second check: a string check alone is a promise, and a shortcut on disk can break it.

```
$ ln -s /etc/passwd workspace/link.txt
$ npm run demo:workspace
✔ 1 "Hello from the workspace! ..."
✖ 2 Path is outside the workspace or is its root
✖ 3 Invalid arguments: $.command: not an allowed value
✔ 4 {"exitCode":0,"stdout":"v26.4.0\n","stderr":""}
completed in 5 steps
```

### 5. `src/tools/command.ts` — a menu, not a shell

```ts
parameters: {
  type: 'object', additionalProperties: false, required: ['command'],
  properties: { command: { type: 'string', enum: names } }
},
async execute(value, signal) {
  signal.throwIfAborted();
  const name = (value as { command: string }).command;
  if (!Object.hasOwn(presets, name)) throw new Error('Command not permitted');
  const preset = presets[name]!;
  ...
  const child = spawn(preset.executable, [...preset.args], {
    cwd, shell: false, signal, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  });
```

The model picks a name from a list you wrote; `rm -rf /` is not on the list, so the enum refuses it before
`execute` runs, and `execute` checks again anyway. `shell: false` means no pipes, no `;`, no `&&`: one
program, fixed arguments, a timeout of ten seconds and a 65,536-character cap per stream.

### 6. `src/core/agent.ts` + `src/config.ts` — the limits are the harness's

```ts
// config.ts: settings come from .env, checked at startup
maxSteps: positiveInt('AGENT_MAX_STEPS', 10),
maxToolCalls: positiveInt('AGENT_MAX_TOOL_CALLS', 30),
maxToolCallsPerTurn: positiveInt('AGENT_MAX_TOOL_CALLS_PER_TURN', 10),
timeoutMs: positiveInt('AGENT_TIMEOUT_MS', 15_000),
```

One `AbortController` carries every stop, so the deadline and a person's stop button take the same road into
the model call and into every running tool. `npm run demo:limits` shows both ends:

```
greedy: tool_limit, tools run: 0
slow:   timeout after 2002 ms
```

## What a harness is not

- **Not the model.** The model is a dependency you pass in (`Model` in `src/core/types.ts:32`); the harness
  never imports a provider, `core/` never imports `models/` or `tools/`.
- **Not a prompt.** A prompt can ask a model to be careful. A check in code is what makes "careful" true.
- **Not an OS sandbox.** The fence stops a path escape and the menu stops an invented command; it does not
  contain a process that means harm. Read [SECURITY.md](../SECURITY.md) before pointing it at a repository you
  do not trust.
- **Not a framework.** There is no registry of plugins, no event bus, no configuration language. One loop, one
  menu, one fence, one signal.

## The course: eight parts

Each part adds one piece, one guard test and one sentence a child can say. One part fits in about an hour.
The ritual is always the same: copy the file, break it, read the error, run `npm run check`.

```
npm run course            the list you are reading now
npm run course -- 3       start part 3: its goal, its files, its demo
npm run course -- 3 --run print part 3, then run its demo
```

| # | Part | In one sentence | Files | Guard |
|---|---|---|---|---|
| 1 | The parrot and the loop | A model is a function: messages in, reply out. | `src/core/types.ts`, `src/core/agent.ts`, `src/models/fake.ts` | `tests/agent.test.ts` (5) |
| 2 | The tool menu | Unchecked arguments never reach your code. | `src/core/registry.ts`, `src/core/validate.ts` | `tests/registry.test.ts` (2) |
| 3 | The fenced playground | The fence lives in code, not in a prompt. | `src/tools/workspace.ts` | `tests/workspace.test.ts` (7) |
| 4 | A menu, not a shell | The model picks from a list you wrote. | `src/tools/command.ts` | `tests/workspace.test.ts` |
| 5 | Three stop buttons | The harness owns the budget, not the model. | `src/core/agent.ts`, `src/config.ts`, `src/demo-limits.ts` | `tests/limits.test.ts` (6) |
| 6 | A real brain | Any provider fits the same shape. | `src/models/your-provider.ts`, `src/config.ts` | `tests/agent.test.ts` |
| 7 | A smaller chat | Untouched, the chat grows every step. | `src/core/context.ts` (yours) | `tests/agent.test.ts` |
| 8 | Your own helper | Small, tested and finished beats big and broken. | `src/tools/` (yours) | your own test |

### Part 1 · The parrot and the loop

**Say this:** a model is a parrot with a list of lines. The loop is the person who keeps asking it.

**Build it:** a fake model that answers from a list, then the loop that calls it. Two files and one test.

```ts
// src/models/fake.ts: the whole model, in ten lines
export function scriptedModel(responses: Reply[]): Model {
  let index = 0;
  return { async generate() {
    const response = responses[index++];
    if (!response) throw new Error('Scripted model exhausted');
    return response;
  } };
}
```

```ts
// src/demo.ts: the wiring, and the first lesson
const model = scriptedModel([
  { content: '', toolCalls: [{ id: 'call-1', name: 'add', arguments: { a: '2', b: 3 } }] },
  { content: '', toolCalls: [{ id: 'call-2', name: 'add', arguments: { a: 2, b: 3 } }] },
  { content: 'The result is 5.' }
]);
const result = await runAgent({ model, tools: [add], prompt: 'Add 2 and 3' });
```

**The thing to see:** the run ends because the third reply has no tool call, not because anything calls
"exit". **The exercise:** delete the third reply. The run now ends with `Scripted model exhausted`. **The guard:**
`executes a tool and returns the final answer`, `stops at the step limit`, `invalid arguments never reach the
tool`, `a throwing tool is recoverable`, `a failing model stops the run with model_error`.

### Part 2 · The tool menu

**Say this:** the model can invent a word. The menu says which words exist.

**Build it:** a registry that checks names at startup, and a validator that checks arguments on every call.

```ts
// src/core/registry.ts
if (!NAME.test(tool.name)) throw new Error(`Invalid tool name: ${tool.name}`);
if (this.tools.has(tool.name)) throw new Error(`Duplicate tool name: ${tool.name}`);
```

```ts
// src/core/validate.ts
if (!matchesType(value, type)) return [`${path}: expected ${type}`];
```

**The thing to see:** `Invalid arguments: $.a: expected number` names the key, so the model can repair the
call. **The exercise:** change the `add` schema from `type: 'number'` to `type: 'string'` and watch the demo
flip: the first call passes, the second is refused. **The guard:** `rejects bad and duplicate tool names`,
`reports nested problems with a path`.

### Part 3 · The fenced playground

**Say this:** a shortcut is a door you did not know was there.

**Build it:** the two path checks, the byte caps and `O_NOFOLLOW`. Then try to leave the folder twice.

```ts
const full = resolve(this.root, path);
const rel = relative(this.root, full);
if (!rel || rel === '..' || rel.startsWith(`..${sep}`)) throw new Error('Path is outside the workspace or is its root');
```

**The thing to see:** `../.env` is refused by a string check; a symbolic link is refused by a check on disk.
**The exercise:** create a link with `ln -s /etc/passwd workspace/link.txt` and try to read it. **The guard:**
`refuses paths that escape the workspace`, `refuses symbolic links`, `refuses to write more than 1 MB, before
touching the file`, `the write limit counts bytes, not characters`, `an escape attempt is a recoverable tool error`.

### Part 4 · A menu, not a shell

**Say this:** the model does not type commands. It picks a card from your hand.

**Build it:** a preset per command, an enum of names in the schema, `shell: false`, a timeout and an output cap.

```ts
commandTool(workspace.root, {
  node_version: { executable: process.execPath, args: ['--version'] }
});
```

**The thing to see:** `Invalid arguments: $.command: not an allowed value` for `rm -rf /`: the refusal happens
before any process exists. **The exercise:** add a preset `lines: { executable: 'wc', args: ['-l', 'notes.txt'] }`
and ask for it. **The guard:** `commands come from a menu only`.

### Part 5 · Three stop buttons

**Say this:** the model has no watch and no purse. You keep both.

**Build it:** a step budget, a tool-call budget, a per-turn budget and one deadline, all on one `AbortSignal`.

```ts
if ((maxToolCallsPerTurn !== undefined && calls.length > maxToolCallsPerTurn)
    || calls.length > maxToolCalls - toolCalls) return stop('tool_limit', step + 1);
```

**The thing to see:** the batch of five is refused whole, so no half-done work exists. A hanging tool ends
with `timeout` on the same signal as a stop button. **The exercise:** set `maxToolCalls: 1` in `src/demo.ts`
and watch the second call become `tool_limit`. **The guard:** `an over-budget batch runs zero tools`, `a hanging
tool is stopped by the deadline`, `a cancelled run never calls the model`, `a turn asking for more than
maxToolCallsPerTurn runs zero tools`.

### Part 6 · A real brain

**Say this:** any brain that speaks the same language fits in the same box.

**Build it:** one adapter file with one function, `generate({ messages, tools, signal })`, and a setting that
chooses it. Keep `src/models/fake.ts` for every test.

```ts
// src/models/your-provider.ts (you write this): the same shape as the fake one
export function providerModel(apiKey: string): Model {
  return {
    async generate({ messages, tools, signal }) {
      signal.throwIfAborted();
      const reply = await callYourProvider({ apiKey, messages, tools });
      return { content: reply.content, toolCalls: reply.toolCalls };
    }
  };
}
```

**The thing to see:** nothing in `src/core/` changes. The loop never learns which provider it is talking to.
**The exercise:** run `npm run demo` with your adapter and with the fake one, and compare the two runs.
**The guard:** the same five tests in `tests/agent.test.ts`, because a real model and a scripted one must both
fit `Model`.

### Part 7 · A smaller chat

**Say this:** a conversation left alone gets fatter at every step.

**Build it:** a function that keeps the first message, the last few turns, and one short summary of the rest.
Do not change the loop: it must still end the same three ways.

```ts
// src/core/context.ts (you write this): keep the shape, drop the bulk
export function trim(messages: Message[], keep = 6): Message[] {
  if (messages.length <= keep) return messages;
  const summary = { role: 'user', content: 'Earlier turns are summarised: ...' } as const;
  return [messages[0]!, summary, ...messages.slice(-keep)];
}
```

**The thing to see:** the loop cannot tell the difference, because a trimmed conversation is still a
conversation. **The exercise:** run a ten-step demo with and without `trim`, and compare `result.steps` and the
number of messages. **The guard:** your own test: `trimmed messages still end the run with completed`.

### Part 8 · Your own helper

**Say this:** small, tested and finished beats big and broken.

**Build it:** pick one job — a homework helper, a story bot, a referee for a playground game — and give it
three things: tools of its own, a fence it cannot leave, a stop it must obey.

1. A tool: name, description, JSON Schema, `execute` (copy `src/tools/command.ts`).
2. A menu: only the presets you want, and `shell: false`.
3. A fence: a workspace of its own, opened with `Workspace.open(folder)`.
4. A test: `scriptedModel` in, one expected ending out. No key, no network.
5. A demo: `src/demo-your-name.ts`, then `node src/demo-your-name.ts`.

**The thing to see:** a whole agent is a demo file. Everything else was already there. **The exercise:** show
the class the transcript, then show the test that would catch the failure the class just saw.

## The reading order

Read the code in this order, and stop when you understand the sentence on the right:

| File | What you learn |
|---|---|
| `src/core/types.ts` | a tool call is a request; the menu is not the kitchen |
| `src/core/agent.ts` | the loop, and the three ways it ends |
| `src/core/registry.ts` | names are checked once, at startup |
| `src/core/validate.ts` | arguments are checked on every call |
| `src/tools/workspace.ts` | a path is checked twice, then opened carefully |
| `src/tools/command.ts` | a menu is safer than a shell |
| `src/config.ts` | limits come from settings, not from code |
| `src/models/fake.ts` | a model is a function |
| `src/demo.ts` | the wiring is the last file, and the only one that knows everyone |
| `tests/` | every sentence above is a test you can run |

## If you remember three things

1. **The model proposes; the harness decides.** Everything else is detail.
2. **A check in code, not a sentence in a prompt.** A prompt can be argued with; a check cannot.
3. **A run reports how it ended.** `completed`, `step_limit`, `tool_limit`, `timeout`, `aborted`,
   `model_error`: a run that stopped correctly is not a run that failed.

The whole harness as one page: [`.agents/diagrams/ai-agent-harness.html`](../.agents/diagrams/ai-agent-harness.html),
served by `npm run server` at `http://127.0.0.1:4321/`.
