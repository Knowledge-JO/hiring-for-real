import { normaliseName } from '../reading/domains.js';

const CLOSE = 0.75;
/** Words companies are often written without. */
const GENERIC = new Set(
  'group holdings holding technologies technology tech solutions services international global nigeria africa the'.split(' '),
);

const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').replace(/&/g, ' and ');
const words = (text: string) =>
  plain(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
const stripped = (text: string) => normaliseName(plain(text)).split(' ').filter(Boolean);

/** Edit distance as a 0 to 1 score. Two swapped letters count once. */
function similarity(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(rows[i - 1]![j]! + 1, row[j - 1]! + 1, rows[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, rows[i - 2]![j - 2]! + 1);
      row.push(cost);
    }
    rows.push(row);
  }
  return 1 - rows[a.length]![b.length]! / Math.max(a.length, b.length, 1);
}

/** Too short to say anything about. */
export const tooShort = (name: string) => stripped(name).join('').length < 3;

/** The name is written in the text, with or without spaces and company suffixes. */
export function names(name: string, text: string): boolean {
  return (
    words(text).join('').includes(words(name).join('')) || stripped(text).join('').includes(stripped(name).join(''))
  );
}

/** The name, a shorter form of it, or a likely typo of it. Generous on purpose. */
export function mentions(name: string, text: string): boolean {
  if (names(name, text)) return true;
  const wanted = stripped(name);
  const core = wanted.filter((w) => !GENERIC.has(w)).join('');
  if (core.length >= 3 && stripped(text).join('').includes(core)) return true;
  const target = wanted.join('');
  const found = words(text);
  for (let size = Math.max(1, wanted.length - 1); size <= wanted.length + 1; size++) {
    for (let at = 0; at + size <= found.length; at++) {
      if (similarity(target, found.slice(at, at + size).join('')) >= CLOSE) return true;
    }
  }
  return false;
}
