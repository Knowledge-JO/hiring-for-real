import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import { FetchModule } from '../fetch/fetch.module.js';
import { SafeFetcher } from '../fetch/safe-fetcher.js';
import { REDIS } from '../redis/redis.module.js';
import { AbstractProvider } from './abstract.provider.js';
import { BraveSource } from './brave.source.js';
import { CompanyFactsProvider } from './company-facts-provider.js';
import { GleifSource } from './gleif.source.js';
import { NameSearch } from './name-search.js';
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
    {
      provide: NameSearch,
      inject: [ConfigService, SafeFetcher],
      useFactory: (config: ConfigService, fetcher: SafeFetcher): NameSearch => {
        const name = config.get<string>('NAME_SEARCH') || 'null';
        if (name === 'null') return new NameSearch();
        if (name !== 'brave') throw new Error(`Unknown NAME_SEARCH: ${name}`);
        const key = config.get<string>('BRAVE_API_KEY')?.trim();
        if (!key) throw new Error('NAME_SEARCH=brave needs BRAVE_API_KEY');
        // The register alone misses small companies, so it only runs beside web search.
        return new NameSearch([new BraveSource(key), new GleifSource(fetcher)]);
      },
    },
  ],
  exports: [CompanyFactsProvider, NameSearch],
})
export class FactsModule {}
