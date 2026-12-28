export const MATCH = 0.85;
export const MAYBE = 0.6;

const NOISE =
  /\b(?:remote|hybrid|on[\s-]?site|in[\s-]office|full[\s-]?time|part[\s-]?time|m\/[wf]\/[dx]|f\/m\/[dx]|all genders|wfh)\b/g;
const SHORT: Record<string, string> = { sr: 'senior', snr: 'senior', jr: 'junior', eng: 'engineer', mgr: 'manager' };
// Words that change which job it is, however similar the spelling.
const LEVEL = /^(?:junior|senior|staff|principal|lead|intern|internship|trainee|apprentice|associate|assistant|head|chief|director|manager|vp|i{1,3}|iv|v|\d+)$/;

const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();

export function normaliseTitle(title: string, locations: string[] = []): string {
  let text = ` ${words(title.toLowerCase().replace(NOISE, ' '))} `;
  const places = locations
    .flatMap((l) => [l, ...l.split(/[,;|/()]| - /)])
    .map(words)
    .filter((p) => p.length >= 2)
    .sort((a, b) => b.length - a.length);
  for (const place of places) {
    const without = text.split(` ${place} `).join(' ');
    if (without.trim()) text = without;
  }
  return text.trim().split(/\s+/).map((w) => SHORT[w] ?? w).join(' ');
}

function ratio(a: string, b: string): number {
  if (!a.length || !b.length) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return 1 - previous[b.length]! / Math.max(a.length, b.length);
}

/** 0 to 1. A score of MATCH or more is a match without asking the model. */
export function titleSimilarity(a: string, b: string, locations: string[] = []): number {
  const left = normaliseTitle(a.slice(0, 200), locations);
  const right = normaliseTitle(b.slice(0, 200), locations);
  if (!left || !right) return 0;
  if (left.replace(/ /g, '') === right.replace(/ /g, '')) return 1;
  const x = left.split(' ').map((w) => w.replace(/(?<=..)s$/, ''));
  const y = right.split(' ').map((w) => w.replace(/(?<=..)s$/, ''));
  const sorted = (w: string[]) => [...w].sort().join(' ');
  const score = Math.max(ratio(left, right), ratio(sorted(x), sorted(y)));
  const onlyX = x.filter((w) => !y.includes(w));
  const onlyY = y.filter((w) => !x.includes(w));
  // A swapped word ("product"/"project") or a changed level needs a second opinion.
  const doubtful = (onlyX.length > 0 && onlyY.length > 0) || [...onlyX, ...onlyY].some((w) => LEVEL.test(w));
  return doubtful ? Math.min(score, MATCH - 0.01) : score;
}
