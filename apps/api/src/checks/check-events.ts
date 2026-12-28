import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';
import { channel, type CheckEvent } from './check-store.js';

type Listener = (event: CheckEvent) => void;

/** One Redis subscriber connection, shared by every open stream. */
@Injectable()
export class CheckEvents implements OnApplicationShutdown {
  private readonly subscriber: Redis;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(@Inject(REDIS) redis: Redis) {
    this.subscriber = redis.duplicate();
    this.subscriber.on('error', () => {});
    this.subscriber.on('message', (name: string, message: string) => {
      const event = JSON.parse(message) as CheckEvent;
      this.listeners.get(name)?.forEach((listener) => listener(event));
    });
  }

  /** Resolves once changes are being received. Returns the way to stop. */
  async subscribe(id: string, listener: Listener): Promise<() => void> {
    const name = channel(id);
    const set = this.listeners.get(name) ?? new Set<Listener>();
    this.listeners.set(name, set.add(listener));
    const stop = () => {
      set.delete(listener);
      if (set.size === 0 && this.listeners.get(name) === set) {
        this.listeners.delete(name);
        this.subscriber.unsubscribe(name).catch(() => {});
      }
    };
    await this.subscriber.subscribe(name);
    return stop;
  }

  async onApplicationShutdown() {
    await this.subscriber.quit().catch(() => this.subscriber.disconnect());
  }
}
