export interface CompanyFacts {
  domain: string | null;
  founded: number | null;
  employees: string | null;
  headOffice: string | null;
}

export type LookupResult =
  | { status: 'found'; facts: CompanyFacts }
  | { status: 'not_found' }
  | { status: 'error' };

export abstract class CompanyFactsProvider {
  abstract byDomain(domain: string): Promise<LookupResult>;
  byName?(name: string): Promise<LookupResult>;
}
