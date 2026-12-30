import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  NotFoundException,
  type BeforeApplicationShutdown,
} from '@nestjs/common';
import {
  answerCompanySchema,
  createCheckSchema,
  STREAM_END_STATUSES,
  type CheckState,
  type CreateCheckResponse,
} from '@hiring/contract';
import type { Response } from 'express';
import { CheckEvents } from './check-events.js';
import type { CheckRecord } from './check-store.js';
import { ChecksService } from './checks.service.js';

const HEARTBEAT_MS = 15_000;
const POSITION_MS = 3_000;

const Id = () => Param('id', new ParseUUIDPipe({ exceptionFactory: () => new NotFoundException() }));

@Controller('checks')
export class ChecksController implements BeforeApplicationShutdown {
  private readonly streams = new Set<() => void>();

  constructor(
    private readonly checks: ChecksService,
    private readonly events: CheckEvents,
  ) {}

  @Post()
  @HttpCode(202)
  async create(@Body() body: unknown, @Ip() ip: string): Promise<CreateCheckResponse> {
    const parsed = createCheckSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('input must be 10 to 20,000 characters');
    return { id: await this.checks.create(parsed.data.input, ip) };
  }

  @Get(':id')
  async get(@Id() id: string): Promise<CheckState> {
    return this.checks.withPosition(await this.checks.read(id));
  }

  @Post(':id/company')
  @HttpCode(202)
  async company(@Id() id: string, @Body() body: unknown): Promise<void> {
    const parsed = answerCompanySchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('send a company or skip');
    await this.checks.answer(id, parsed.data);
  }

  @Delete(':id')
  @HttpCode(204)
  async cancel(@Id() id: string): Promise<void> {
    await this.checks.cancel(id);
  }

  @Get(':id/events')
  async stream(@Id() id: string, @Res() response: Response): Promise<void> {
    let rev = 0;
    let last = '';
    let open = true;
    let ready = false;
    const early: CheckRecord[] = [];
    const timers: NodeJS.Timeout[] = [];
    let stop = () => {};

    const close = () => {
      if (!open) return;
      open = false;
      timers.forEach(clearInterval);
      stop();
      this.streams.delete(close);
      if (response.headersSent) response.end();
    };
    const send = (state: CheckState, from: number) => {
      if (!open || from < rev) return;
      rev = from;
      const data = JSON.stringify(state);
      if (data !== last) response.write(`data: ${(last = data)}\n\n`);
      if (STREAM_END_STATUSES.includes(state.status)) close();
    };
    const refresh = async () => {
      const record = await this.checks.read(id);
      send(await this.checks.withPosition(record), record.rev);
    };

    response.on('close', close);
    // Subscribe first, then read, so no change falls between the two.
    stop = await this.events.subscribe(id, (event) => {
      if ('deleted' in event) close();
      else if (!ready) early.push(event);
      else send(event.state, event.rev);
    });
    try {
      const record = await this.checks.read(id);
      const state = await this.checks.withPosition(record);
      if (!open) return stop();
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      this.streams.add(close);
      ready = true;
      send(state, record.rev);
      early.forEach((event) => send(event.state, event.rev));
    } catch (error) {
      stop();
      throw error;
    }
    if (!open) return;
    timers.push(setInterval(() => response.write(': ping\n\n'), HEARTBEAT_MS));
    // Keeps the queue position fresh and notices a dead worker.
    timers.push(setInterval(() => void refresh().catch(close), POSITION_MS));
  }

  beforeApplicationShutdown() {
    this.streams.forEach((close) => close());
  }
}
