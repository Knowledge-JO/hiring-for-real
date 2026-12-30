import { randomUUID } from 'node:crypto';
import { HttpException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import ipaddr from 'ipaddr.js';
import { REDIS } from '../redis/redis.module.js';
import { CheckQueue } from './check-queue.js';

export const MAX_WAITING = 30;
const PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;

/** One person: an IPv4 address, or an IPv6 /64. */
export function clientKey(ip: string): string {
  if (!ipaddr.isValid(ip)) return 'unknown';
  const address = ipaddr.process(ip);
  if (address.kind() === 'ipv4') return address.toString();
  return `${(address as ipaddr.IPv6).parts.slice(0, 4).map((p) => p.toString(16)).join(':')}::/64`;
}

@Injectable()
export class Limits {
  private readonly perHour: number;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly queue: CheckQueue,
    config: ConfigService,
  ) {
    const set = Number(config.get<string>('CHECKS_PER_HOUR'));
    this.perHour = Number.isInteger(set) && set > 0 ? set : PER_HOUR;
  }

  /** Runs `add` only while the queue has room. One at a time, so the count cannot be passed. */
  withRoom<T>(add: () => Promise<T>): Promise<T> {
    const result = this.tail.then(async () => {
      if ((await this.queue.waiting()) >= MAX_WAITING) throw new ServiceUnavailableException('the queue is full');
      return add();
    });
    this.tail = result.catch(() => {});
    return result;
  }

  /** Room first, so a request refused for a full queue costs the person nothing. */
  admit<T>(ip: string, add: () => Promise<T>): Promise<T> {
    return this.withRoom(async () => {
      const key = `limit:${clientKey(ip)}`;
      const now = Date.now();
      await this.redis.zremrangebyscore(key, 0, now - HOUR_MS);
      if ((await this.redis.zcard(key)) >= this.perHour) throw new HttpException('hourly limit reached', 429);
      const hit = randomUUID();
      await this.redis.multi().zadd(key, now, hit).pexpire(key, HOUR_MS).exec();
      try {
        return await add();
      } catch (error) {
        await this.redis.zrem(key, hit);
        throw error;
      }
    });
  }
}
