# Made-up fixtures

Every company, person, domain, board token and job in this folder is INVENTED for tests.
None of them is a real company. Domains use real suffixes (.com) but are not registered to anyone we know of
and are only served by the test stub (apps/api/test/checks.e2e.test.ts), never by the network.

- greenhouse/ : Greenhouse public job-board list (boards-api.greenhouse.io/v1/boards/<token>/jobs shape)
- lever/      : Lever public postings list (api.lever.co/v0/postings/<token> shape, a JSON array)
- ashby/      : Ashby public job-board list (api.ashbyhq.com/posting-api/job-board/<token> shape)
- sites/      : company home pages that link to a board
- posts/      : pasted job posts, one per expected case
