import { CompanyFactsProvider, type LookupResult } from './company-facts-provider.js';

export class NullProvider extends CompanyFactsProvider {
  async byDomain(): Promise<LookupResult> {
    return { status: 'error' };
  }
}
