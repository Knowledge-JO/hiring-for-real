import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { isPublicAddress } from './address.js';
import { directTransport, NetSafeFetcher, type RawResponse, type Resolve, type Transport } from './net-safe-fetcher.js';
import { FetchError } from './safe-fetcher.js';

const DNS: Record<string, string[]> = {
  'public.test': ['93.184.216.34'],
  'private.test': ['10.0.0.5'],
  'mixed.test': ['93.184.216.34', '127.0.0.1'],
};
const resolve: Resolve = async (host) => {
  const found = DNS[host];
  if (!found) throw new FetchError('dns_not_found');
  return found.map((address) => ({ address, family: 4 }));
};
const reply = (status: number, location?: string): RawResponse => ({
  status,
  headers: location ? { location } : {},
  body: Buffer.from('ok'),
});

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => 'fetched',
    (error: FetchError) => error.code,
  );

describe('blocked addresses', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.100.100.200', '168.63.129.16',
    '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00:ec2::254', 'ff02::1',
    '::ffff:127.0.0.1', '64:ff9b::a00:1', '2002:7f00:1::1', 'fe80::1%eth0',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it('accepts public addresses', () => {
    expect(isPublicAddress('93.184.216.34')).toBe(true);
    expect(isPublicAddress('2606:4700:4700::1111')).toBe(true);
  });

  it.each([
    'http://localhost/', 'http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/',
    'http://2130706433/', 'http://[::ffff:10.0.0.1]/', 'http://private.test/', 'http://mixed.test/',
    'file:///etc/passwd', 'http://public.test:6379/', 'http://user:pw@public.test/',
  ])('never connects to %s', async (url) => {
    const transport = vi.fn<Transport>(async () => reply(200));
    await expect(code(new NetSafeFetcher(resolve, transport).fetch(url))).resolves.toBe('blocked');
    expect(transport).not.toHaveBeenCalled();
  });
});

describe('redirects', () => {
  it.each(['http://127.0.0.1/', 'http://private.test/', 'http://[::1]/', 'ftp://public.test/'])(
    'refuses a redirect to %s',
    async (location) => {
      const transport = vi.fn<Transport>(async () => reply(302, location));
      await expect(code(new NetSafeFetcher(resolve, transport).fetch('http://public.test/'))).resolves.toBe('blocked');
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  it('follows three redirects and no more', async () => {
    const transport = vi.fn<Transport>(async () => reply(302, '/next'));
    const fetcher = new NetSafeFetcher(resolve, transport);
    await expect(code(fetcher.fetch('http://public.test/'))).resolves.toBe('too_many_redirects');
    expect(transport).toHaveBeenCalledTimes(4);
  });

  it('reports a missing name on the first hop only', async () => {
    const transport: Transport = async () => reply(301, 'https://gone.test/');
    await expect(code(new NetSafeFetcher(resolve, transport).fetch('https://gone.test/'))).resolves.toBe('dns_not_found');
    await expect(code(new NetSafeFetcher(resolve, transport).fetch('https://public.test/'))).resolves.toBe('network');
  });
});

describe('connecting', () => {
  it('connects to the checked address, keeps the host name and stops at 2 MB', async () => {
    const server = http.createServer((request, response) => {
      if (request.url === '/big') response.end(Buffer.alloc(3 * 1024 * 1024));
      else response.end(`${request.headers.host} ${request.headers.cookie ?? 'no-cookie'}`);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    const address = { address: '127.0.0.1', family: 4 };
    const signal = AbortSignal.timeout(5000);

    const raw = await directTransport(new URL(`http://nowhere.test:${port}/`), address, signal);
    expect(raw.body.toString()).toBe(`nowhere.test:${port} no-cookie`);
    await expect(code(directTransport(new URL(`http://nowhere.test:${port}/big`), address, signal))).resolves.toBe('too_large');
    server.close();
  });
});
