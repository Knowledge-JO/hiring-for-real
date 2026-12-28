import { Module } from '@nestjs/common';
import { NetSafeFetcher } from './net-safe-fetcher.js';
import { SafeFetcher } from './safe-fetcher.js';

@Module({
  providers: [{ provide: SafeFetcher, useFactory: () => new NetSafeFetcher() }],
  exports: [SafeFetcher],
})
export class FetchModule {}
