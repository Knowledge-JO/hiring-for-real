export interface FetchResult {
  /** Final URL after redirects. */
  url: string;
  status: number;
  contentType: string;
  body: string;
}

export type FetchErrorCode =
  | 'invalid_url'
  | 'blocked'
  | 'dns_not_found' // only for the first hop: the name does not exist
  | 'dns_error'
  | 'timeout'
  | 'too_large'
  | 'too_many_redirects'
  | 'network';

export class FetchError extends Error {
  constructor(readonly code: FetchErrorCode) {
    super(`fetch failed: ${code}`);
    this.name = 'FetchError';
  }
}

export abstract class SafeFetcher {
  abstract fetch(url: string, options?: { signal?: AbortSignal }): Promise<FetchResult>;
}
