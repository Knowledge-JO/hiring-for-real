import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CheckStore } from './checks/check-store.js';
import { FactsModule } from './facts/facts.module.js';
import { WebsiteAge } from './facts/website-age.js';
import { FetchModule } from './fetch/fetch.module.js';
import { JobReader } from './llm/job-reader.js';
import { LlmModule } from './llm/llm.module.js';
import { RedisModule } from './redis/redis.module.js';
import { CheckWorker } from './worker/check-worker.js';
import { Pipeline } from './worker/pipeline.js';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), RedisModule, LlmModule, FetchModule, FactsModule],
  providers: [CheckStore, JobReader, WebsiteAge, Pipeline, CheckWorker],
})
export class WorkerModule {}
