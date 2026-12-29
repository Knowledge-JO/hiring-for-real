import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { LlmClient } from '../llm/llm-client.js';
import { REDIS } from '../redis/redis.module.js';

@Controller('health')
export class HealthController {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly llm: LlmClient,
  ) {}

  @Get()
  async health() {
    const timeout = new Promise<false>((resolve) => setTimeout(resolve, 2000, false).unref());
    const redis = await Promise.race([this.redis.ping().then(() => true, () => false), timeout]);
    const status = { redis, model: await this.llm.isHealthy() };
    if (!redis) throw new ServiceUnavailableException(status);
    return status;
  }
}
