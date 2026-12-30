// Drives the pair in a real pseudo-terminal: node drive.mjs <runtime path or name> <label>
import { createRequire } from 'node:module';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
// node-pty 1.1.0 ships its macOS helper without the executable bit.
if (process.platform === 'darwin') chmodSync(join(dirname(require.resolve('node-pty/package.json')), 'prebuilds', `darwin-${process.arch}`, 'spawn-helper'), 0o755);
const pty = require('node-pty');
const { Terminal } = require('@xterm/headless');

const here = dirname(fileURLToPath(import.meta.url));
const win = process.platform === 'win32';
const [runtime, label] = process.argv.slice(2);
const ui = join(here, win ? 'ui.exe' : 'ui');
const golden = readFileSync(join(here, '../src/tui/__tests__/__snapshots__/frames/wizard-ask-120x40.txt'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(40); } return undefined; };
const box = (s) => s.split('\n').map((l) => l.trim()).filter((l) => /^[╭│╰]/.test(l)).join('\n');
let failed = 0;
const check = (scenario, name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${label} ${scenario}: ${name}${detail ? ` (${detail})` : ''}`); };

function open(scenario, { thenLine = false } = {}) {
  const log = join(here, `log-${label}-${scenario}.jsonl`);
  rmSync(log, { force: true });
  const term = new Terminal({ cols: 120, rows: 40, allowProposedApi: true });
  const env = { ...process.env, TERM: 'xterm-256color', SPIKE_LOG: log, SPIKE_UI: ui };
  let file = runtime, args = [join(here, 'parent.mjs')];
  if (thenLine) {
    if (win) {
      const cmd = join(here, `then-${label}.cmd`);
      writeFileSync(cmd, `@"${runtime}" "${join(here, 'parent.mjs')}"\r\n@"${process.execPath}" "${join(here, 'after.mjs')}"\r\n`);
      file = 'cmd.exe'; args = ['/d', '/c', cmd];
    } else { file = 'sh'; args = ['-c', `"${runtime}" parent.mjs; "${process.execPath}" after.mjs`]; }
  }
  const p = pty.spawn(file, args, { cols: 120, rows: 40, cwd: here, env });
  let exited = false, raw = '';
  p.onExit(() => { exited = true; });
  p.onData((d) => { raw += d; term.write(d); });
  term.onData((d) => { if (!exited) p.write(d); });
  const events = () => existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return {
    p, events, raw: () => raw, exited: () => exited,
    got: (method) => events().filter((e) => e.m?.method === method),
    pid: () => events().find((e) => e.ev === 'spawned')?.pid,
    screen: () => { const b = term.buffer.active; return Array.from({ length: term.rows }, (_, i) => b.getLine(i + b.viewportY)?.translateToString(true) ?? '').join('\n'); },
    resize: (c, r) => { term.resize(c, r); p.resize(c, r); },
  };
}

const scenarios = {
  async answer(s) {
    const t = open(s);
    const drawn = await until(() => box(t.screen()) === box(golden));
    check(s, 'dialog text equals the Ink snapshot', drawn);
    if (!drawn) console.log(t.screen(), JSON.stringify(t.events()));
    t.p.write('\x1b[B'); await sleep(200); t.p.write('\r');
    const intent = await until(() => t.got('intent')[0]);
    check(s, 'arrow and enter choose the second option', intent?.m.params.value === 'pages');
    const closed = await until(() => t.got('closed')[0]);
    check(s, 'the UI closes when told', closed, closed && `${closed.dt - intent.dt} ms`);
    check(s, 'the wizard outlives the UI and exits itself', await until(t.exited));
    await sleep(150);
    check(s, 'the exit line is left on the normal screen', t.screen().includes('EXIT LINE') && !/[╭│╰]/.test(t.screen()));
    console.log(`INFO ${label} ${s}: ready ${t.got('ready')[0]?.dt} ms after start`);
  },
  async ctrlc(s) {
    const t = open(s);
    await until(() => box(t.screen()) === box(golden));
    t.p.write('\x03');
    check(s, 'ctrl+c reaches the wizard as a message', await until(() => t.got('interrupt')[0]));
    await sleep(500);
    check(s, 'both processes are still running', !t.exited() && alive(t.pid()));
    check(s, 'no signal was raised', !t.events().some((e) => e.ev === 'parent-SIGINT'));
    t.p.write('\r'); await until(t.exited);
  },
  async resize(s) {
    const t = open(s);
    await until(() => box(t.screen()) === box(golden));
    t.resize(100, 30);
    check(s, 'the UI sees the new size', await until(() => t.got('size').some((e) => e.m.params.w === 100 && e.m.params.h === 30)));
    check(s, 'the dialog redraws whole at the new size', await until(() => box(t.screen()) === box(golden)));
    t.p.write('\r'); await until(t.exited);
  },
  async uicrash(s) {
    const t = open(s, { thenLine: true });
    await until(() => box(t.screen()) === box(golden));
    process.kill(t.pid(), 'SIGKILL');
    check(s, 'the wizard notices and prints its exit line', await until(() => t.screen().includes('EXIT LINE')));
    check(s, 'the next program starts', await until(() => t.raw().includes('READY>')));
    await sleep(300);
    for (const c of 'hello') { t.p.write(c); await sleep(30); }
    await sleep(300);
    const echoed = t.screen().includes('READY> hello');
    const early = t.raw().includes('GOT[');
    t.p.write('\r');
    const got = await until(() => t.raw().includes('GOT[hello]'), 5000);
    check(s, 'typing is echoed again', echoed);
    check(s, 'input is read by line again', got && !early);
    await until(t.exited, 3000);
  },
  async parentcrash(s) {
    const t = open(s);
    await until(() => box(t.screen()) === box(golden));
    const pid = t.pid();
    process.kill(t.p.pid, 'SIGKILL');
    check(s, 'the UI exits when the wizard is killed', await until(() => !alive(pid), 5000));
    if (alive(pid)) process.kill(pid, 'SIGKILL');
  },
};

for (const [name, run] of Object.entries(scenarios)) {
  try { await run(name); } catch (e) { failed++; console.log(`FAIL ${label} ${name}: ${e.stack}`); }
}
console.log(`${label} on ${process.platform}-${process.arch}: ${failed ? `${failed} FAILED` : 'all passed'}`);
process.exit(failed ? 1 : 0);
