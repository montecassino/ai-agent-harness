// The course: npm run course            all eight parts, in teaching order
//              npm run course -- 3       one part, and the commands to type next
//              npm run course -- 3 --run run that part's demo as well
// A part with no demo yet is a part the class builds: no code, just the goal.
import { spawnSync } from 'node:child_process';

type Part = {
  n: number;
  title: string;
  rule: string;    // one sentence to say before the lesson starts
  build: string;   // what the class adds in this part
  files: string[]; // what changes on disk
  demo?: string;   // the npm script that shows it running
  test?: string;   // the test file that guards it
};

const parts: Part[] = [
  {
    n: 1,
    title: 'The parrot and the loop',
    rule: 'A model is a function: messages in, reply out.',
    build: 'Build a fake model that answers from a list, then the loop that calls it.',
    files: ['src/core/types.ts', 'src/core/agent.ts', 'src/models/fake.ts'],
    demo: 'demo',
    test: 'tests/agent.test.ts'
  },
  {
    n: 2,
    title: 'The tool menu',
    rule: 'Unchecked arguments never reach your code.',
    build: 'Give the agent two tools, then ask for a bad name and a bad argument.',
    files: ['src/core/registry.ts', 'src/core/validate.ts'],
    demo: 'demo',
    test: 'tests/registry.test.ts'
  },
  {
    n: 3,
    title: 'The fenced playground',
    rule: 'The fence lives in code, not in a prompt.',
    build: 'Try to read ../.env, then a shortcut out of the folder. Watch both fail.',
    files: ['src/tools/workspace.ts'],
    demo: 'demo:workspace',
    test: 'tests/workspace.test.ts'
  },
  {
    n: 4,
    title: 'A menu, not a shell',
    rule: 'The model picks from a list you wrote.',
    build: 'Add three safe commands, then ask for rm -rf / and watch the validator refuse.',
    files: ['src/tools/command.ts'],
    demo: 'demo:workspace',
    test: 'tests/workspace.test.ts'
  },
  {
    n: 5,
    title: 'Three stop buttons',
    rule: 'The harness owns the budget, not the model.',
    build: 'Make a greedy model ask for five calls with a budget of three, then a tool that hangs.',
    files: ['src/core/agent.ts', 'src/config.ts', 'src/demo-limits.ts'],
    demo: 'demo:limits',
    test: 'tests/limits.test.ts'
  },
  {
    n: 6,
    title: 'A real brain',
    rule: 'Any provider fits the same shape.',
    build: 'Write one adapter: messages in, reply out. Keep the fake model for tests.',
    files: ['src/models/your-provider.ts', 'src/config.ts'],
    test: 'tests/agent.test.ts'
  },
  {
    n: 7,
    title: 'A smaller chat',
    rule: 'Untouched, the chat grows every step.',
    build: 'Keep the last few turns and a short summary of the rest.',
    files: ['src/core/context.ts'],
    test: 'tests/agent.test.ts'
  },
  {
    n: 8,
    title: 'Your own helper',
    rule: 'Small, tested and finished beats big and broken.',
    build: 'Pick a job, add your tools, your fence and a stop button, then show the class.',
    files: ['src/tools/']
  }
];

const args = process.argv.slice(2);
const wanted = args.find((arg) => /^\d+$/.test(arg));
const run = args.includes('--run');
const pad = (text: string, width: number) => text.padEnd(width).slice(0, width);

function list(): void {
  console.log('AI-Agent-Harness · the course\n');
  console.log('The model proposes. Your code decides.\n');
  for (const part of parts) {
    const ready = part.demo ? 'demo' : 'build';
    console.log(` ${String(part.n).padStart(2)}  ${pad(part.title, 26)} ${pad(ready, 5)} ${part.build}`);
  }
  console.log('\nStart one part:  npm run course -- 3');
  console.log('Then run it:     npm run course -- 3 --run');
  console.log('The whole page:  npm run server   (then open http://127.0.0.1:4321/)');
}

function lesson(part: Part): number {
  console.log(`Part ${part.n} · ${part.title}\n`);
  console.log(`Rule:    ${part.rule}`);
  console.log(`Build:   ${part.build}`);
  console.log(`Files:   ${part.files.join(', ')}`);
  if (part.demo) console.log(`Demo:    npm run ${part.demo}`);
  else console.log('Demo:    none yet: this part is yours to build');
  if (part.test) console.log(`Test:    ${part.test}`);
  console.log('\nRitual:  copy the file, break it, read the error, then npm run check');
  if (!part.demo) return 0;
  if (!run) {
    console.log(`\nNext:    npm run course -- ${part.n} --run`);
    return 0;
  }
  console.log(`\n▶ npm run ${part.demo}\n`);
  // shell: false, and only a name from this file: the class never passes its own.
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  return spawnSync(npm, ['run', part.demo], { stdio: 'inherit' }).status ?? 1;
}

if (wanted === undefined) {
  list();
} else {
  const part = parts.find((item) => item.n === Number(wanted));
  if (!part) {
    console.error(`No part ${wanted}. The course has parts 1 to ${parts.length}.`);
    process.exit(1);
  }
  process.exit(lesson(part));
}
