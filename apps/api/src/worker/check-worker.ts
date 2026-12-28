import { Injectable, Logger, type BeforeApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { QUEUE_NAME, type CheckJob } from '../checks/check-queue.js';
import { CheckStore, isFinal } from '../checks/check-store.js';
import { abortable } from '../fetch/net-safe-fetcher.js';
import { connect, disconnect, redisUrl } from '../redis/redis.module.js';
import { Pipeline } from './pipeline.js';

export const CHECK_TIMEOUT_MS = 150_000;
const CONCURRENCY = 3;
const CANCEL_POLL_MS = 500;

class TimedOut extends Error {}

@Injectable()
export class CheckWorker implements OnModuleInit, BeforeApplicationShutdown {
  private readonly logger = new Logger(CheckWorker.name);
  private connection?: Redis;
  private worker?: Worker<CheckJob>;

  constructor(
    private readonly config: ConfigService,
    private readonly store: CheckStore,
    private readonly pipeline: Pipeline,
  ) {}

  onModuleInit() {
    this.connection = connect(redisUrl(this.config));
    this.worker = new Worker<CheckJob>(QUEUE_NAME, (job) => this.process(job.data.id), {
      connection: this.connection,
      concurrency: CONCURRENCY,
    });
    this.worker.on('error', () => this.logger.error('queue connection error'));
    this.worker.on('failed', (job) => {
      if (job) void this.fail(job.data.id, 'INTERNAL').catch(() => {});
    });
  }

  private async process(id: string): Promise<void> {
    const record = await this.store.get(id);
    if (!record || isFinal(record.state.status) || record.state.status === 'needs_company') {
      await this.store.deleteText(id);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = setTimeout(() => controller.abort(new TimedOut()), CHECK_TIMEOUT_MS);
    const cancelled = setInterval(() => {
      this.store.exists(id).then(
        (exists) => exists || controller.abort(new Error('cancelled')),
        () => {},
      );
    }, CANCEL_POLL_MS);

    try {
      await this.store.update(id, { status: 'reading', queuePosition: null }, { startedAt: Date.now() });
      const work = this.pipeline.run({
        input: record.saved ? null : await this.store.text(id),
        saved: record.saved,
        answer: record.answer,
        signal,
        progress: async (status) => {
          signal.throwIfAborted();
          await this.store.update(id, { status });
        },
      });
      const outcome = await abortable(work, signal);
      // The text goes before the state says the check has ended.
      await this.store.deleteText(id);
      if (outcome.status === 'done') await this.store.update(id, { status: 'done', result: outcome.result });
      else if (outcome.status === 'needs_text') await this.store.update(id, { status: 'needs_text' });
      else {
        const { saved, company } = outcome;
        await this.store.update(id, { status: 'needs_company', company }, { saved, startedAt: null });
      }
    } catch (error) {
      // The message is left out on purpose: it could hold post text or a fetched page.
      const reason = error instanceof TimedOut ? 'TIMEOUT' : 'INTERNAL';
      if (await this.store.exists(id)) this.logger.warn(`check ${id} failed: ${reason}`);
      await this.fail(id, reason);
    } finally {
      clearTimeout(timeout);
      clearInterval(cancelled);
      await this.store.deleteText(id);
    }
  }

  private async fail(id: string, error: 'TIMEOUT' | 'INTERNAL'): Promise<void> {
    await this.store.deleteText(id);
    await this.store.update(id, { status: 'failed', error });
  }

  async beforeApplicationShutdown() {
    await this.worker?.close();
    if (this.connection) await disconnect(this.connection);
  }
}
