import * as http from 'node:http';
import * as net from 'node:net';
import { startCallbackServer } from '../oauth';
import { logToFile } from '@utils/debug';

vi.mock(import('@utils/debug'), () => ({ logToFile: vi.fn() }));

const authUrl = 'https://oauth.example.test/authorize?state=flow-state';

function request(port: number, path: string, cookie?: string) {
  return new Promise<{
    statusCode: number | undefined;
    headers: http.IncomingHttpHeaders;
    body: string;
  }>((resolve, reject) => {
    const req = http.get(
      {
        hostname: '127.0.0.1',
        port,
        path,
        agent: false,
        headers: cookie ? { Cookie: cookie } : undefined,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (body += chunk));
        res.on('error', reject);
        res.on('end', () =>
          resolve({ statusCode: res.statusCode, headers: res.headers, body }),
        );
      },
    );
    req.on('error', reject);
    req.setTimeout(2000, () =>
      req.destroy(new Error('HTTP request timed out')),
    );
  });
}

function rawRequest(port: number, payload: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let response = '';
    const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
      socket.write(payload);
    });
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => (response += chunk));
    socket.on('error', reject);
    socket.on('close', () => resolve(response));
    socket.setTimeout(2000, () => {
      socket.destroy(new Error('Server did not close the HTTP connection'));
    });
  });
}

describe('OAuth callback HTTP server', () => {
  let callbackServer: Awaited<ReturnType<typeof startCallbackServer>>;
  let port: number;

  beforeEach(async () => {
    vi.clearAllMocks();
    callbackServer = await startCallbackServer(authUrl, 0);
    port = (callbackServer.server.address() as net.AddressInfo).port;
  });

  afterEach(async () => {
    callbackServer.server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      callbackServer.server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  });

  it('redirects /authorize and accepts its callback', async () => {
    const cookie = 'local-dev-session=test-session';
    const callback = callbackServer.waitForCallback();

    const redirect = await request(port, '/authorize', cookie);

    expect(redirect.statusCode).toBe(302);
    expect(redirect.headers.location).toBe(authUrl);
    expect(callbackServer.server.address()).toMatchObject({
      address: '127.0.0.1',
    });
    const squatter = net.createServer().listen(0);
    await new Promise((resolve) => squatter.once('listening', resolve));
    const taken = (squatter.address() as net.AddressInfo).port;
    await expect(startCallbackServer(authUrl, taken)).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
    squatter.close();
    const onSettled = vi.fn();
    void callback.then(onSettled, onSettled);
    const forged = [
      '/callback?code=forged',
      '/callback?code=forged&state=other-state',
      '/callback?error=access_denied',
      '/callback?error=access_denied&state=other-state',
    ];
    for (const path of forged) {
      expect((await request(port, path)).statusCode).toBe(400);
    }
    expect(onSettled).not.toHaveBeenCalled();

    const response = await request(
      port,
      '/callback?code=test-code&state=flow-state',
      cookie,
    );

    expect(response.statusCode).toBe(200);
    await expect(callback).resolves.toBe('test-code');
  });

  it.each([
    ['a code', '/callback?code=early-code&state=flow-state', 200],
    ['an error', '/callback?error=access_denied&state=flow-state', 200],
  ])(
    'keeps %s that arrives before the flow waits for it',
    async (_kind, path, status) => {
      const response = await request(port, path);

      expect(response.statusCode).toBe(status);
      const callback = callbackServer.waitForCallback();
      if (path.includes('code=')) {
        await expect(callback).resolves.toBe('early-code');
      } else {
        await expect(callback).rejects.toMatchObject({ code: 'access_denied' });
      }
    },
  );

  it.each(['/authorize', '/callback?code=private-authorization-code'])(
    'explains oversized headers on %s and allows a retry without logging secrets',
    async (path) => {
      const secretCookie = 'private-cookie-secret';
      const secretCode = 'private-authorization-code';
      const callbackUrl = `http://localhost:${port}${path}`;
      const callback = callbackServer.waitForCallback();
      const onSettled = vi.fn();
      void callback.then(onSettled, onSettled);

      const response = await rawRequest(
        port,
        `GET ${path} HTTP/1.1\r\nHost: localhost:${port}\r\nCookie: session=${secretCookie}${'x'.repeat(
          http.maxHeaderSize + 1024,
        )}\r\n\r\n`,
      );

      expect(response).toMatch(/^HTTP\/1\.1 431 /);
      expect(response).toMatch(/Connection: close/i);
      expect(response).toMatch(/Content-Type: text\/html/i);
      expect(response).toMatch(/(?:private|incognito).*window/i);
      expect(response).toContain(`${http.maxHeaderSize / 1024} KiB`);
      expect(response).toMatch(/clear cookies for localhost/i);
      expect(response).toMatch(/Cache-Control: no-store/i);
      expect(onSettled).not.toHaveBeenCalled();

      const retry = await request(
        port,
        `/callback?code=${secretCode}&state=flow-state`,
      );

      expect(retry.statusCode).toBe(200);
      await expect(callback).resolves.toBe(secretCode);
      const logs = JSON.stringify(vi.mocked(logToFile).mock.calls);
      expect(logs).toContain('HPE_HEADER_OVERFLOW');
      expect(logs).not.toContain(secretCookie);
      expect(logs).not.toContain(secretCode);
      expect(logs).not.toContain(callbackUrl);
    },
  );

  it.each([
    'INVALID METHOD / HTTP/1.1\r\nHost: localhost\r\n\r\n',
    'GET // HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n',
  ])('returns 400 and keeps waiting for malformed HTTP %j', async (payload) => {
    const callback = callbackServer.waitForCallback();
    const onSettled = vi.fn();
    void callback.then(onSettled, onSettled);

    const response = await rawRequest(port, payload);

    expect(response).toMatch(/^HTTP\/1\.1 400 /);
    expect(response).toMatch(/Connection: close/i);
    expect(response).not.toMatch(/(?:private|incognito).*window/i);
    expect(onSettled).not.toHaveBeenCalled();
    const retry = await request(port, '/callback?code=ok&state=flow-state');
    expect(retry.statusCode).toBe(200);
    await expect(callback).resolves.toBe('ok');
  });
});
