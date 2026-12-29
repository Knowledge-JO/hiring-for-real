import {
  STREAM_END_STATUSES,
  checkStateSchema,
  createCheckResponseSchema,
  type AnswerCompany,
  type CheckState,
} from '@hiring/contract';
import { fakeClient } from './fake';

export interface Client {
  create(input: string): Promise<string>;
  answer(id: string, body: AnswerCompany): Promise<void>;
  cancel(id: string): Promise<void>;
  // Reports each state until a stream-ending one. Returns a function that stops it.
  follow(id: string, onState: (state: CheckState) => void, onFail: () => void): () => void;
}

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`API ${status}`);
  }
}

const base = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001').replace(/\/$/, '');
const POLL_MS = 3000;
const MAX_POLL_FAILURES = 10;

async function send(path: string, method: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(`${base}${path}`, {
    method,
    signal,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new ApiError(response.status);
  return response;
}

function parseState(data: string): CheckState | null {
  try {
    return checkStateSchema.parse(JSON.parse(data));
  } catch {
    return null;
  }
}

const realClient: Client = {
  async create(input) {
    const response = await send('/checks', 'POST', { input });
    return createCheckResponseSchema.parse(await response.json()).id;
  },

  async answer(id, body) {
    await send(`/checks/${id}/company`, 'POST', body);
  },

  async cancel(id) {
    await send(`/checks/${id}`, 'DELETE');
  },

  follow(id, onState, onFail) {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let source: EventSource | null = null;
    let failures = 0;

    const stop = () => {
      abort.abort();
      clearTimeout(timer);
      source?.close();
    };

    const deliver = (state: CheckState) => {
      if (STREAM_END_STATUSES.includes(state.status)) stop();
      onState(state);
    };

    const poll = async () => {
      try {
        const response = await send(`/checks/${id}`, 'GET', undefined, abort.signal);
        const state = checkStateSchema.parse(await response.json());
        if (abort.signal.aborted) return;
        failures = 0;
        deliver(state);
      } catch (error) {
        if (abort.signal.aborted) return;
        failures += 1;
        const gone = error instanceof ApiError && error.status === 404;
        if (gone || failures >= MAX_POLL_FAILURES) {
          stop();
          onFail();
          return;
        }
      }
      if (!abort.signal.aborted) timer = setTimeout(poll, POLL_MS);
    };

    const fallBack = () => {
      source?.close();
      source = null;
      void poll();
    };

    if (typeof EventSource === 'undefined') {
      void poll();
    } else {
      source = new EventSource(`${base}/checks/${id}/events`);
      source.onmessage = (event: MessageEvent<string>) => {
        if (!source) return;
        const state = parseState(event.data);
        if (state) deliver(state);
        else fallBack();
      };
      source.onerror = () => {
        if (source) fallBack();
      };
    }

    return stop;
  },
};

export const client: Client = process.env.NEXT_PUBLIC_FAKE_API === '1' ? fakeClient : realClient;
