import { describe, expect, it } from 'vitest';
import { MATCH, MAYBE, titleSimilarity } from './title-match.js';

describe('title matching', () => {
  it.each<[string, string, string[]]>([
    ['Senior Software Engineer', 'senior software engineer (Remote)', []],
    ['Sr. Software Engineer - Berlin', 'Senior Software Engineer', ['Berlin, Germany']],
    ['Front End Developer, Full-time', 'Frontend Developer', []],
    ['Software Engineer, Payments', 'Software Engineer - Payment', []],
  ])('matches %s with %s', (a, b, places) => {
    expect(titleSimilarity(a, b, places)).toBeGreaterThanOrEqual(MATCH);
  });

  it.each([
    ['Product Manager', 'Project Manager'],
    ['Software Engineer II', 'Software Engineer III'],
    ['Senior Data Analyst', 'Data Analyst'],
  ])('leaves %s and %s to the model', (a, b) => {
    const score = titleSimilarity(a, b);
    expect(score).toBeGreaterThanOrEqual(MAYBE);
    expect(score).toBeLessThan(MATCH);
  });

  it('rejects different jobs', () => {
    expect(titleSimilarity('Warehouse Associate', 'Staff Software Engineer')).toBeLessThan(MAYBE);
    expect(titleSimilarity('Remote', 'Engineer')).toBe(0);
  });
});
