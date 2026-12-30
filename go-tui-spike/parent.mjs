// Stands in for the Wizard: owns the run, spawns the Go UI on the inherited terminal, talks on a private channel.
import { spawn } from 'node:child_process';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:net';

const log = (o) => appendFileSync(process.env.SPIKE_LOG, JSON.stringify({ t: Math.round(performance.now()), ...o }) + '\n');
const win = process.platform === 'win32';
const RESTORE = '\x1b[?1049l\x1b[?25h\x1b[?2004l\x1b[<u\x1b[0m';
const t0 = performance.now();
let send = () => {};

function attach(ch, buffered = '') {
  let buf = buffered;
  send = (m) => ch.write(JSON.stringify(m) + '\n');
  const drain = () => {
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      log({ ev: 'recv', m, dt: Math.round(performance.now() - t0) });
      if (m.method === 'intent') send({ method: 'shutdown' });
    }
  };
  ch.on('data', (d) => { buf += d; drain(); });
  ch.on('error', (e) => log({ ev: 'channel-error', code: e.code }));
  drain();
  send({ method: 'snapshot', params: { v: 1, source: 'integration-nextjs', prompt: 'Which router does this app use?', options: [{ Label: 'App Router', Value: 'app' }, { Label: 'Pages Router', Value: 'pages' }] } });
}

function watch(ui) {
  log({ ev: 'spawned', pid: ui.pid });
  ui.on('error', (e) => { log({ ev: 'spawn-error', code: e.code }); process.exit(3); });
  ui.on('exit', (code, sig) => {
    log({ ev: 'ui-exit', code, sig });
    if (code !== 0) {
      process.stdout.write(RESTORE);
      process.stdin.setRawMode(true);
      process.stdin.setRawMode(false);
    }
    console.log('EXIT LINE from the wizard process');
    process.exit(0);
  });
}

process.on('SIGINT', () => log({ ev: 'parent-SIGINT' }));
const stdio = ['inherit', 'inherit', 'inherit'];
if (win) {
  const path = `\\\\.\\pipe\\wizard-ui-${randomUUID()}`;
  const token = randomUUID();
  const server = createServer((sock) => {
    let head = '';
    const onData = (d) => {
      head += d;
      const i = head.indexOf('\n');
      if (i < 0) return;
      sock.off('data', onData);
      const given = Buffer.from(head.slice(0, i));
      if (given.length !== token.length || !timingSafeEqual(given, Buffer.from(token))) return sock.destroy();
      server.close();
      attach(sock, head.slice(i + 1));
    };
    sock.on('data', onData);
  });
  server.listen(path, () => watch(spawn(process.env.SPIKE_UI, [], { stdio, env: { ...process.env, SPIKE_PIPE: path, SPIKE_TOKEN: token } })));
} else {
  const ui = spawn(process.env.SPIKE_UI, [], { stdio: [...stdio, 'pipe'] });
  attach(ui.stdio[3]);
  watch(ui);
}
