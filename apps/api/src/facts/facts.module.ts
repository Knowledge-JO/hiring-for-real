import { Module } from '@nestjs/common';
import { CompanyFactsProvider } from './company-facts-provider.js';
import { NullProvider } from './null.provider.js';

@Module({
  providers: [{ provide: CompanyFactsProvider, useClass: NullProvider }],
  exports: [CompanyFactsProvider],
})
export class FactsModule {}
