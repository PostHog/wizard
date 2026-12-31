import * as http from 'node:http';
import * as net from 'node:net';
import { listenOnLoopback } from '../loopback-listen';

const originalListen: unknown = Object.getOwnPropertyDescriptor(
  net.Server.prototype,
  'listen',
)?.value;

function failIpv6Bind(code: string) {
  vi.spyOn(net.Server.prototype, 'listen').mockImplementation(function (
    this: net.Server,
    ...args: unknown[]
  ) {
    if (args[1] !== '::1') {
      return Reflect.apply(
        originalListen as (...listenArgs: unknown[]) => net.Server,
        this,
        args,
      );
    }
    const error = Object.assign(new Error(code), { code });
    process.nextTick(() => this.emit('error', error));
    return this;
  });
}

describe('listenOnLoopback', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(['EADDRNOTAVAIL', 'EAFNOSUPPORT'])(
    'serves IPv4 alone when the host has no IPv6 loopback (%s)',
    async (code) => {
      failIpv6Bind(code);
      const server = http.createServer();

      await listenOnLoopback(server, 0);

      expect(server.listening).toBe(true);
      await new Promise((resolve) => server.close(resolve));
    },
  );

  it.each(['EADDRINUSE', 'EACCES', 'EPERM'])(
    'gives the port up when [::1] cannot be held (%s)',
    async (code) => {
      failIpv6Bind(code);
      const server = http.createServer();

      await expect(listenOnLoopback(server, 0)).rejects.toMatchObject({
        code,
      });
      expect(server.listening).toBe(false);
    },
  );
});
