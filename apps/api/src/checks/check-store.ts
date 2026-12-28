import { Inject, Injectable } from '@nestjs/common';
import type { AnswerCompany, CheckState, CheckStatus } from '@hiring/contract';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';
import type { Saved } from '../worker/pipeline.js';

export interface CheckRecord {
  state: CheckState;
  /** Rises with every change, so a stream never goes backwards. */
  rev: number;
  jobId: string;
  updatedAt: number;
  startedAt: number | null;
  /** Facts derived from the post. Never the post itself. */
  saved?: Saved;
  answer?: AnswerCompany;
}

export type CheckEvent = CheckRecord | { deleted: true };

const RESULT_TTL = 24 * 60 * 60;
const TEXT_TTL = 60 * 60;
const FINAL: readonly CheckStatus[] = ['done', 'failed', 'needs_text'];

export const isFinal = (status: CheckStatus) => FINAL.includes(status);
export const channel = (id: string) => `check:${id}:events`;
const key = (id: string) => `check:${id}`;
const textKey = (id: string) => `check:${id}:text`;
const answerKey = (id: string) => `check:${id}:answered`;

@Injectable()
export class CheckStore {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async create(id: string, input: string): Promise<void> {
    const record: CheckRecord = {
      state: { id, status: 'queued', queuePosition: null, company: null, result: null, error: null },
      rev: 1,
      jobId: id,
      updatedAt: Date.now(),
      startedAt: null,
    };
    try {
      await this.redis.set(textKey(id), input, 'EX', TEXT_TTL);
      await this.redis.set(key(id), JSON.stringify(record), 'EX', RESULT_TTL);
    } catch {
      // A Redis error carries the command's arguments, so it is not passed on.
      throw new Error('could not store the check');
    }
  }

  async get(id: string): Promise<CheckRecord | null> {
    const raw = await this.redis.get(key(id));
    return raw ? (JSON.parse(raw) as CheckRecord) : null;
  }

  /** Changes a check that still exists and has not ended. A deleted one stays deleted. */
  async update(
    id: string,
    change: Partial<Omit<CheckState, 'id'>>,
    extra: Partial<Pick<CheckRecord, 'jobId' | 'startedAt' | 'saved' | 'answer'>> = {},
  ): Promise<boolean> {
    const record = await this.get(id);
    if (!record || isFinal(record.state.status)) return false;
    const next: CheckRecord = {
      ...record,
      ...extra,
      state: { ...record.state, ...change },
      rev: record.rev + 1,
      updatedAt: Date.now(),
    };
    const json = JSON.stringify(next);
    const written = await this.redis.set(key(id), json, 'EX', RESULT_TTL, 'XX');
    if (!written) return false;
    await this.redis.publish(channel(id), json);
    return true;
  }

  async exists(id: string): Promise<boolean> {
    return (await this.redis.exists(key(id))) === 1;
  }

  text(id: string): Promise<string | null> {
    return this.redis.get(textKey(id));
  }

  async deleteText(id: string): Promise<void> {
    await this.redis.del(textKey(id));
  }

  /** True for the first answer only. */
  async claimAnswer(id: string): Promise<boolean> {
    return (await this.redis.set(answerKey(id), '1', 'EX', RESULT_TTL, 'NX')) !== null;
  }

  async delete(id: string): Promise<void> {
    await this.redis.del(key(id), textKey(id), answerKey(id));
    await this.redis.publish(channel(id), JSON.stringify({ deleted: true }));
  }
}
