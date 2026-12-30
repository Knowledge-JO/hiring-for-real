import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import { FetchModule } from '../fetch/fetch.module.js';
import { SafeFetcher } from '../fetch/safe-fetcher.js';
import { REDIS } from '../redis/redis.module.js';
import { AbstractProvider } from './abstract.provider.js';
import { CompanyFactsProvider } from './company-facts-provider.js';
import { NullProvider } from './null.provider.js';

@Module({
  imports: [ConfigModule, FetchModule],
  providers: [
    {
      provide: CompanyFactsProvider,
      inject: [ConfigService, SafeFetcher, REDIS],
      useFactory: (config: ConfigService, fetcher: SafeFetcher, redis: Redis): CompanyFactsProvider => {
        const name = config.get<string>('FACTS_PROVIDER') || 'null';
        if (name === 'null') return new NullProvider();
        if (name === 'abstract') return new AbstractProvider(fetcher, config.get<string>('ABSTRACT_API_KEY') || '', redis);
        throw new Error(`Unknown FACTS_PROVIDER: ${name}`);
      },
    },
  ],
  exports: [CompanyFactsProvider],
})
export class FactsModule {}
