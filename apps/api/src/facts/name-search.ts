import type { LookupResult } from './company-facts-provider.js';

export interface NameSource {
  /** `not_found` only when a search finished and nothing like the name turned up. */
  byName(name: string, signal: AbortSignal): Promise<LookupResult>;
}

export class NameSearch {
  constructor(readonly sources: NameSource[] = []) {}
}

export const found = (domain: string | null): LookupResult => ({
  status: 'found',
  facts: { domain, founded: null, employees: null, headOffice: null },
});
