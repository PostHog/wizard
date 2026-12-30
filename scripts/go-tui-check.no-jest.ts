/**
 * Runs the real `mcp add` and `mcp remove` in a pseudo-terminal, once with each
 * TUI, and checks that Ink and Go show the same screens, leave the same config
 * and end the same way. Then puts the Go TUI through a crash, a resize, Ctrl+C
 * and a killed Wizard.
 *
 * Every run gets a throwaway HOME, so no real editor config changes, and no run
 * sends telemetry or opens a browser.
 *
 * Usage: tsx scripts/go-tui-check.no-jest.ts [scenario]
 */

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
// eslint-disable-next-line no-restricted-imports -- finds where two packages are installed
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, type IPty } from 'node-pty';
import xterm, { type IBufferLine, type Terminal } from '@xterm/headless';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const WINDOWS = process.platform === 'win32';

// node-pty ships its macOS helper without the executable bit.
if (process.platform === 'darwin') {
  const pty = path.dirname(require.resolve('node-pty/package.json'));
  const helper = `prebuilds/darwin-${process.arch}/spawn-helper`;
  fs.chmodSync(path.join(pty, helper), 0o755);
}
const goEnv = (name: string) =>
  execFileSync('go', ['env', name], { encoding: 'utf8' }).trim();
const GO_ENV = Object.fromEntries(
  ['GOPATH', 'GOMODCACHE', 'GOCACHE'].map((name) => [name, goEnv(name)]),
);

type Tui = 'ink' | 'go';
type Size = { cols: number; rows: number };
const SIZE: Size = { cols: 120, rows: 40 };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(read: () => T, ms = 15_000): Promise<T | undefined> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = read();
    if (value) return value;
    await sleep(30);
  }
  return undefined;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const failures: string[] = [];
function check(scenario: string, name: string, ok: unknown, detail = ''): void {
  if (!ok) failures.push(`${scenario}: ${name}`);
  console.log(`${ok ? '✔' : '✗'} ${scenario}: ${name}`);
  if (!ok && detail) console.log(detail.replace(/^/gm, '    │ '));
}

/** A throwaway home where VS Code looks installed, on every platform. */
class Home {
  readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-go-tui-'));
  readonly log = path.join(this.dir, 'wizard.log');
  readonly config: string;

  constructor(installed = false) {
    const settings =
      process.platform === 'darwin'
        ? 'Library/Application Support/Code/User'
        : WINDOWS
        ? 'AppData/Roaming/Code/User'
        : '.config/Code/User';
    this.config = path.join(this.dir, settings, 'mcp.json');
    fs.mkdirSync(path.dirname(this.config), { recursive: true });
    if (installed) {
      const server = { type: 'http', url: 'https://mcp.posthog.com/mcp' };
      const config = JSON.stringify({ servers: { posthog: server } });
      fs.writeFileSync(this.config, config);
    }
  }

  hasServer(): boolean {
    return (
      fs.existsSync(this.config) &&
      fs.readFileSync(this.config, 'utf8').includes('mcp.posthog.com')
    );
  }

  /** Each Go process this run started, with the Wizard's own pid. */
  goPids(): { go: number; wizard: number }[] {
    if (!fs.existsSync(this.log)) return [];
    const lines = fs.readFileSync(this.log, 'utf8');
    return [...lines.matchAll(/\[go-tui\] started (\d+) from (\d+)/g)].map(
      (m) => ({ go: Number(m[1]), wizard: Number(m[2]) }),
    );
  }
}

class Run {
  exitCode: number | null = null;
  raw = '';
  private readonly pty: IPty;
  private readonly term: Terminal;

  constructor(readonly home: Home, args: string[], size: Size = SIZE) {
    this.term = new xterm.Terminal({ ...size, allowProposedApi: true });
    const wizard = [
      '--import',
      pathToFileURL(require.resolve('tsx')).href,
      '--import',
      './scripts/markdown-loader.no-jest.mjs',
      'bin.ts',
      ...args,
      '--no-telemetry',
      `--log-file=${home.log}`,
    ];
    const stty = (when: string) => `stty -a > "${home.dir}/stty-${when}"`;
    const [file, argv] = WINDOWS
      ? [process.execPath, wizard]
      : [
          '/bin/sh',
          [
            '-c',
            `${stty('before')}; "$@"; c=$?; sleep 0.5; ${stty(
              'after',
            )}; exit $c`,
            'sh',
            process.execPath,
            ...wizard,
          ],
        ];
    this.pty = spawn(file, argv, {
      ...size,
      cwd: ROOT,
      env: {
        ...(WINDOWS ? process.env : {}),
        ...GO_ENV,
        PATH: process.env.PATH ?? '',
        HOME: home.dir,
        USERPROFILE: home.dir,
        APPDATA: path.join(home.dir, 'AppData/Roaming'),
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        TSX_TSCONFIG_PATH: 'tsconfig.base.json',
      },
    });
    this.pty.onExit(({ exitCode }) => (this.exitCode = exitCode));
    this.pty.onData((data) => {
      this.raw += data;
      this.term.write(data);
    });
    // The terminal's own answers, such as to a size or feature query.
    this.term.onData((data) => {
      if (this.exitCode === null) this.pty.write(data);
    });
  }

  screen(): string {
    return this.rows((line) => line.translateToString(true)).join('\n');
  }

  /** The screen with each character's colour and weight, to compare two runs. */
  cells(): string[] {
    return this.rows((line) => {
      const cells: string[] = [];
      for (let x = 0; x < this.term.cols; x++) {
        const cell = line.getCell(x);
        if (!cell) continue;
        const char = cell.getChars() || ' ';
        const look = [
          cell.getFgColorMode(),
          cell.getFgColor(),
          // Ink loses the bold of dim text where it wraps.
          cell.isDim() ? 0 : cell.isBold(),
          cell.isDim(),
        ];
        const back = [cell.getBgColorMode(), cell.getBgColor()];
        cells.push([char, ...(char === ' ' ? [] : look), ...back].join());
      }
      return cells.join(' ');
    });
  }

  shows(text: string): Promise<boolean | undefined> {
    return until(() => this.screen().includes(text));
  }

  ended(): Promise<boolean | undefined> {
    return until(() => this.exitCode !== null);
  }

  async press(...keys: string[]): Promise<void> {
    for (const key of keys) {
      // Both TUIs drop a key pressed in the same moment as a redraw.
      await sleep(150);
      this.pty.write(key);
    }
  }

  resize({ cols, rows }: Size): void {
    this.term.resize(cols, rows);
    this.pty.resize(cols, rows);
  }

  /** Whether the shell got its terminal back as it was. */
  terminalRestored(): boolean {
    const onNormalScreen = this.term.buffer.active.type === 'normal';
    if (WINDOWS) return onNormalScreen;
    // macOS sets pendin whenever a program leaves raw mode, and clears it on the next read.
    const stty = (when: string) =>
      fs
        .readFileSync(path.join(this.home.dir, `stty-${when}`), 'utf8')
        .replace(/ -?pendin/, '');
    return onNormalScreen && stty('before') === stty('after');
  }

  kill(): void {
    if (this.exitCode === null) this.pty.kill();
  }

  private rows<T>(read: (line: IBufferLine) => T): T[] {
    const buffer = this.term.buffer.active;
    const rows: T[] = [];
    for (let y = 0; y < this.term.rows; y++) {
      const line = buffer.getLine(y + buffer.viewportY);
      if (line) rows.push(read(line));
    }
    return rows;
  }
}

const KEY = { enter: '\r', down: '\x1b[B', esc: '\x1b', ctrlC: '\x03' };

const open: Run[] = [];
function start(home: Home, command: string, tui: Tui, size?: Size): Run {
  const run = new Run(home, ['mcp', command, `--tui=${tui}`], size);
  open.push(run);
  return run;
}

/** One journey in one TUI: what each step's screen looked like, and how it ended. */
type Journey = { screens: string[]; cells: string[][]; run: Run; home: Home };

async function journey(
  tui: Tui,
  command: 'add' | 'remove',
  size: Size,
  steps: { shows: string; press: string[] }[],
): Promise<Journey> {
  const home = new Home(command === 'remove');
  const run = start(home, command, tui, size);
  const screens: string[] = [];
  const cells: string[][] = [];
  for (const step of steps) {
    if (!(await run.shows(step.shows))) {
      check(
        command,
        `${tui} shows "${step.shows}"`,
        false,
        run.screen().trim(),
      );
      run.kill();
      break;
    }
    await sleep(300);
    screens.push(run.screen());
    cells.push(run.cells());
    await run.press(...step.press);
  }
  await run.ended();
  return { screens, cells, run, home };
}

const JOURNEYS = {
  add: [
    { shows: 'Press enter to continue', press: [KEY.enter] },
    { shows: 'Connect PostHog to your AI assistants', press: [KEY.esc] },
  ],
  remove: [
    { shows: 'Select the coding agents', press: [KEY.enter] },
    { shows: '◼', press: [KEY.down, KEY.enter] },
    { shows: 'Press enter to continue', press: [KEY.enter] },
  ],
};

async function compare(command: 'add' | 'remove', size: Size): Promise<void> {
  const name = `${command} at ${size.cols}x${size.rows}`;
  const [ink, go] = await Promise.all(
    (['ink', 'go'] as const).map((tui) =>
      journey(tui, command, size, JOURNEYS[command]),
    ),
  );
  JOURNEYS[command].forEach((step, i) => {
    const differs = (ink.cells[i] ?? []).findIndex(
      (row, y) => row !== go.cells[i]?.[y],
    );
    check(
      name,
      `"${step.shows}" looks the same`,
      ink.cells[i] && differs === -1,
      `row ${differs}\n${ink.screens[i]}\n${go.screens[i]}\n${ink.cells[i]?.[
        differs
      ]?.slice(0, 400)}\n${go.cells[i]?.[differs]?.slice(0, 400)}`,
    );
  });
  for (const [tui, { run, home }] of [
    ['ink', ink],
    ['go', go],
  ] as const) {
    check(name, `${tui} exits 0`, run.exitCode === 0, String(run.exitCode));
    check(name, `${tui} gives the terminal back`, run.terminalRestored());
    check(
      name,
      `${tui} changed the config`,
      home.hasServer() === (command === 'add'),
    );
  }
  check(
    name,
    'both leave the same exit line',
    ink.run.screen() === go.run.screen(),
    `${ink.run.screen().trim()}\n${go.run.screen().trim()}`,
  );
  check(name, 'the Go run used Go', go.home.goPids().length === 1);
}

const PICKER = 'Select the coding agents';

const scenarios: Record<string, () => Promise<void>> = {
  add: () => compare('add', SIZE),
  'add small': () => compare('add', { cols: 80, rows: 28 }),
  remove: () => compare('remove', SIZE),

  async interrupt() {
    const runs = (['ink', 'go'] as const).map((tui) =>
      start(new Home(true), 'remove', tui),
    );
    for (const run of runs) {
      await run.shows(PICKER);
      await run.press(KEY.ctrlC);
      await run.ended();
      check('ctrl+c', 'exits 130', run.exitCode === 130, String(run.exitCode));
      check('ctrl+c', 'gives the terminal back', run.terminalRestored());
      check('ctrl+c', 'removes nothing', run.home.hasServer());
    }
    check(
      'ctrl+c',
      'leaves the same exit line',
      runs[0].screen() === runs[1].screen(),
      runs.map((run) => run.screen().trim()).join('\n'),
    );
  },

  async crash() {
    const run = start(new Home(true), 'remove', 'go');
    await run.shows(PICKER);
    process.kill(run.home.goPids()[0].go, 'SIGKILL');
    const again = await until(() => run.home.goPids()[1]);
    check('crash', 'starts the Go TUI again', again);
    await sleep(1_000);
    check('crash', 'shows the same screen', await run.shows(PICKER));
    await run.press(KEY.enter, KEY.down, KEY.enter);
    check('crash', 'carries on', await run.shows('Press enter to continue'));
    check('crash', 'did the work', !run.home.hasServer());
    if (again) process.kill(again.go, 'SIGKILL');
    await run.ended();
    check('crash', 'a second one exits 1', run.exitCode === 1);
    check('crash', 'names the way round it', run.raw.includes('--tui=ink'));
    check('crash', 'gives the terminal back', run.terminalRestored());
  },

  async resize() {
    const run = start(new Home(true), 'remove', 'go');
    await run.shows(PICKER);
    run.resize({ cols: 70, rows: 20 });
    check('resize', 'says when it is too small', await run.shows('70×20'));
    run.resize({ cols: 90, rows: 30 });
    check('resize', 'redraws when it fits', await run.shows(PICKER));
    const title = run.screen().split('\n')[0];
    check('resize', 'fills the new width', title.trimEnd().length >= 88, title);
    await run.press(KEY.esc);
    await run.ended();
    check('resize', 'exits 0', run.exitCode === 0);
  },

  async unported() {
    const run = new Run(new Home(), ['mcp', 'tutorial', '--tui=go']);
    open.push(run);
    const screen = await until(() => run.screen().includes('PostHog Wizard'));
    check('not in Go yet', 'draws the command with Ink', screen);
    await run.press(KEY.ctrlC);
    await run.ended();
    const said = run.raw.includes('does not draw this command yet');
    check('not in Go yet', 'says so', said, run.raw.slice(0, 200));
    check('not in Go yet', 'starts no Go TUI', run.home.goPids().length === 0);
  },

  async orphan() {
    const run = start(new Home(true), 'remove', 'go');
    await run.shows(PICKER);
    const { go, wizard } = run.home.goPids()[0];
    process.kill(wizard, 'SIGKILL');
    check(
      'killed wizard',
      'ends the Go TUI',
      await until(() => !alive(go), 5_000),
    );
    await run.ended();
    check('killed wizard', 'gives the terminal back', run.terminalRestored());
  },
};

async function main(): Promise<void> {
  const only = process.argv[2];
  const picked = Object.entries(scenarios).filter(
    ([name]) => !only || name === only,
  );
  // Build once, so the runs below don't all build at the same time.
  execFileSync(
    'go',
    ['build', '-o', `bin/wizard-tui${WINDOWS ? '.exe' : ''}`, '.'],
    {
      cwd: path.join(ROOT, 'tui-go'),
      env: { ...process.env, CGO_ENABLED: '0' },
    },
  );
  await Promise.all(
    picked.map(async ([name, scenario]) => {
      try {
        await scenario();
      } catch (error) {
        check(name, 'ran', false, String(error));
      }
    }),
  );
  for (const run of open) {
    run.kill();
    fs.rmSync(run.home.dir, { recursive: true, force: true, maxRetries: 5 });
  }
  console.log(
    failures.length ? `\n${failures.length} failed` : '\nAll checks passed',
  );
  process.exit(failures.length ? 1 : 0);
}

void main();
