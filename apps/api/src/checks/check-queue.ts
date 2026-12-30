import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { REDIS } from '../redis/redis.module.js';

export const QUEUE_NAME = 'checks';

export interface CheckJob {
  id: string; // the check id and nothing else: job data never holds post text
}

@Injectable()
export class CheckQueue implements OnApplicationShutdown {
  private readonly queue: Queue<CheckJob>;

  constructor(@Inject(REDIS) redis: Redis) {
    this.queue = new Queue<CheckJob>(QUEUE_NAME, { connection: redis });
    this.queue.on('error', () => {});
  }

  async add(id: string, jobId: string): Promise<void> {
    await this.queue.add('check', { id }, { jobId, attempts: 1, removeOnComplete: true, removeOnFail: { age: 3600 } });
  }

  waiting(): Promise<number> {
    return this.queue.getWaitingCount();
  }

  /** 1 is next in line. */
  async position(jobId: string): Promise<number | null> {
    const index = (await this.queue.getWaiting()).findIndex((job) => job?.id === jobId);
    return index < 0 ? null : index + 1;
  }

  async isLost(jobId: string): Promise<boolean> {
    const job = await this.queue.getJob(jobId);
    return !job || (await job.isFailed());
  }

  async remove(jobId: string): Promise<void> {
    // An active job cannot be removed. The worker notices the deleted check itself.
    await this.queue.remove(jobId).catch(() => {});
  }

  async onApplicationShutdown() {
    await this.queue.close();
  }
}
