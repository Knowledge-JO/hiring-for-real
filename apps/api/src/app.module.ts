import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CheckEvents } from './checks/check-events.js';
import { CheckQueue } from './checks/check-queue.js';
import { CheckStore } from './checks/check-store.js';
import { ChecksController } from './checks/checks.controller.js';
import { ChecksService } from './checks/checks.service.js';
import { Limits } from './checks/limits.js';
import { HealthController } from './checks/health.controller.js';
import { FactsModule } from './facts/facts.module.js';
import { FetchModule } from './fetch/fetch.module.js';
import { LlmModule } from './llm/llm.module.js';
import { RedisModule } from './redis/redis.module.js';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), RedisModule, LlmModule, FetchModule, FactsModule],
  controllers: [ChecksController, HealthController],
  providers: [CheckStore, CheckQueue, CheckEvents, ChecksService, Limits],
})
export class AppModule {}
