import { lookup, Resolver } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { isPublicAddress } from './address.js';
import { FetchError, SafeFetcher, type FetchResult } from './safe-fetcher.js';

export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 3;
export const TIMEOUT_MS = 8_000;
export const USER_AGENT = 'JobCheckerBot/1.0';

export interface Address {
  address: string;
  family: number;
}
export type Resolve = (hostname: string) => Promise<Address[]>;
export interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}
export type Transport = (url: URL, address: Address, signal: AbortSignal) => Promise<RawResponse>;

export const resolvePublicDns: Resolve = async (hostname) => {
  try {
    return await lookup(hostname, { all: true, verbatim: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOTFOUND') throw new FetchError('dns_error');
    // lookup() says ENOTFOUND for several things. Only a real NXDOMAIN counts.
    const resolver = new Resolver({ timeout: 3000, tries: 1 });
    const code = await resolver.resolve4(hostname).then(
      () => 'OK',
      (e: NodeJS.ErrnoException) => e.code,
    );
    throw new FetchError(code === 'ENOTFOUND' ? 'dns_not_found' : 'dns_error');
  }
};

/** Connects straight to the given address. Never uses a proxy, cookies or credentials. */
export const directTransport: Transport = (url, address, signal) =>
  new Promise((resolve, reject) => {
    const secure = url.protocol === 'https:';
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const options: https.RequestOptions = {
      protocol: url.protocol,
      host: address.address,
      family: address.family,
      port: url.port || (secure ? 443 : 80),
      path: url.pathname + url.search,
      method: 'GET',
      agent: false,
      signal,
      headers: {
        host: url.host,
        'user-agent': USER_AGENT,
        accept: 'text/html,application/json;q=0.9,*/*;q=0.5',
        'accept-encoding': 'identity',
      },
      ...(secure && !isIP(hostname) ? { servername: hostname } : {}),
    };
    const request = (secure ? https : http).request(options, (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          reject(new FetchError('too_large'));
          request.destroy();
        } else chunks.push(chunk);
      });
      response.on('end', () =>
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }),
      );
      response.on('error', () => reject(new FetchError('network')));
    });
    request.on('error', () => reject(new FetchError('network')));
    request.end();
  });

function parseUrl(raw: string, base?: URL): URL {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    throw new FetchError('invalid_url');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchError('blocked');
  // URL drops the default port, so only 80 or 443 on the other protocol can remain.
  if (!['', '80', '443'].includes(url.port)) throw new FetchError('blocked');
  if (url.username || url.password) throw new FetchError('blocked');
  url.hash = '';
  return url;
}

function decode(raw: RawResponse): string {
  const encoding = String(raw.headers['content-encoding'] ?? '').toLowerCase();
  const limit = { maxOutputLength: MAX_BYTES };
  let body = raw.body;
  try {
    if (encoding === 'gzip') body = gunzipSync(body, limit);
    else if (encoding === 'br') body = brotliDecompressSync(body, limit);
    else if (encoding === 'deflate') body = inflateSync(body, limit);
  } catch {
    throw new FetchError('too_large');
  }
  const charset = /charset=["']?([\w-]+)/i.exec(String(raw.headers['content-type'] ?? ''))?.[1];
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(body);
  } catch {
    return body.toString('utf8');
  }
}

export class NetSafeFetcher extends SafeFetcher {
  constructor(
    private readonly resolve: Resolve = resolvePublicDns,
    private readonly transport: Transport = directTransport,
    private readonly timeoutMs = TIMEOUT_MS,
  ) {
    super();
  }

  async fetch(rawUrl: string, options: { signal?: AbortSignal } = {}): Promise<FetchResult> {
    const deadline = AbortSignal.timeout(this.timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    try {
      return await abortable(this.follow(rawUrl, signal), signal);
    } catch (error) {
      if (options.signal?.aborted) throw options.signal.reason;
      if (deadline.aborted) throw new FetchError('timeout');
      throw error instanceof FetchError ? error : new FetchError('network');
    }
  }

  private async follow(rawUrl: string, signal: AbortSignal): Promise<FetchResult> {
    let url = parseUrl(rawUrl);
    for (let hop = 0; ; hop++) {
      const address = await this.check(url, hop);
      signal.throwIfAborted();
      const raw = await this.transport(url, address, signal);
      const location = raw.headers.location;
      if ([301, 302, 303, 307, 308].includes(raw.status) && location) {
        if (hop >= MAX_REDIRECTS) throw new FetchError('too_many_redirects');
        url = parseUrl(location, url);
        continue;
      }
      if (raw.body.length > MAX_BYTES) throw new FetchError('too_large');
      return {
        url: url.href,
        status: raw.status,
        contentType: String(raw.headers['content-type'] ?? ''),
        body: decode(raw),
      };
    }
  }

  /** Resolves the host and refuses it if any of its addresses is not public. */
  private async check(url: URL, hop: number): Promise<Address> {
    const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (host === 'localhost' || host.endsWith('.localhost')) throw new FetchError('blocked');
    let addresses: Address[];
    const family = isIP(host);
    if (family) addresses = [{ address: host, family }];
    else {
      try {
        addresses = await this.resolve(host);
      } catch (error) {
        const code = error instanceof FetchError ? error.code : 'dns_error';
        throw new FetchError(hop === 0 ? code : 'network');
      }
    }
    const [first] = addresses;
    if (!first) throw new FetchError(hop === 0 ? 'dns_error' : 'network');
    if (!addresses.every((a) => isPublicAddress(a.address))) throw new FetchError('blocked');
    return first;
  }
}

export function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}
