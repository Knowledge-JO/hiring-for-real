import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AnswerCompany, CheckState } from '@hiring/contract';
import { CheckQueue } from './check-queue.js';
import { CheckStore, type CheckRecord } from './check-store.js';
import { Limits } from './limits.js';

const GRACE_MS = 5_000;
const STUCK_MS = 180_000; // the worker gives up at 150s, so past this it is gone

@Injectable()
export class ChecksService {
  constructor(
    private readonly store: CheckStore,
    private readonly queue: CheckQueue,
    private readonly limits: Limits,
  ) {}

  create(input: string, ip: string): Promise<string> {
    return this.limits.admit(ip, () => this.enqueue(input));
  }

  private async enqueue(input: string): Promise<string> {
    const id = randomUUID();
    await this.store.create(id, input);
    try {
      await this.queue.add(id, id);
    } catch (error) {
      await this.store.delete(id);
      throw error;
    }
    return id;
  }

  /** The current record. A check whose worker died is marked failed here. */
  async read(id: string): Promise<CheckRecord> {
    let record = await this.store.get(id);
    if (!record) throw new NotFoundException();
    const { status } = record.state;
    if (['done', 'failed', 'needs_text', 'needs_company'].includes(status)) return record;

    const stuck = record.startedAt !== null && Date.now() - record.startedAt > STUCK_MS;
    const lost = Date.now() - record.updatedAt > GRACE_MS && (await this.queue.isLost(record.jobId));
    if (stuck || lost) {
      await this.store.update(id, { status: 'failed', error: stuck ? 'TIMEOUT' : 'INTERNAL' });
      await this.store.deleteText(id);
      record = await this.store.get(id);
      if (!record) throw new NotFoundException();
    }
    return record;
  }

  async withPosition(record: CheckRecord): Promise<CheckState> {
    if (record.state.status !== 'queued') return record.state;
    return { ...record.state, queuePosition: await this.queue.position(record.jobId) };
  }

  answer(id: string, answer: AnswerCompany): Promise<void> {
    // An answer rejoins the queue, so it needs room too. It does not count against the hour.
    return this.limits.withRoom(() => this.requeue(id, answer));
  }

  private async requeue(id: string, answer: AnswerCompany): Promise<void> {
    const record = await this.read(id);
    if (record.state.status !== 'needs_company' || !(await this.store.claimAnswer(id))) {
      throw new ConflictException('This check is not waiting for a company.');
    }
    const jobId = `${id}-answer`;
    await this.store.update(id, { status: 'queued', company: null }, { jobId, answer, startedAt: null });
    await this.queue.add(id, jobId);
  }

  async cancel(id: string): Promise<void> {
    await this.store.delete(id);
    await this.queue.remove(id);
    await this.queue.remove(`${id}-answer`);
  }
}
