import type * as http from 'node:http';
import * as net from 'node:net';

const IPV6_LOOPBACK_MISSING_CODES = new Set(['EADDRNOTAVAIL', 'EAFNOSUPPORT']);

function bind(server: net.Server, port: number, host?: string) {
  return new Promise<void>((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, host, resolve);
  });
}

export async function listenOnLoopback(
  server: http.Server,
  port: number,
): Promise<void> {
  const probe = net.createServer();
  await bind(probe, port);
  const freePort = (probe.address() as net.AddressInfo).port;
  await new Promise((resolve) => probe.close(resolve));
  await bind(server, freePort, '127.0.0.1');
  const ipv6 = net.createServer((socket) => server.emit('connection', socket));
  server.on('close', () => ipv6.close());
  try {
    await bind(ipv6, freePort, '::1');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (IPV6_LOOPBACK_MISSING_CODES.has(code)) return;
    server.close();
    throw error;
  }
}
