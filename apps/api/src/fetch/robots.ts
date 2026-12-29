const AGENT = 'jobcheckerbot';

/** `*` wildcard and `$` end anchor, without building a regex from untrusted text. */
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*');
  const first = parts[0] ?? '';
  if (!path.startsWith(first)) return false;
  let at = first.length;
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i] ?? '';
    if (anchored && i === parts.length - 1) return path.length - part.length >= at && path.endsWith(part);
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return !anchored || at === path.length;
}

export function robotsAllows(robots: string, path: string): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let open = false;
  for (const line of robots.split(/\r?\n/)) {
    const [, key, value = ''] = /^\s*([a-z-]+)\s*:\s*([^#]*)/i.exec(line) ?? [];
    if (!key) continue;
    const name = key.toLowerCase();
    if (name === 'user-agent') {
      if (!open) groups.push({ agents: [], rules: [] });
      groups.at(-1)?.agents.push(value.trim().toLowerCase());
      open = true;
    } else if (name === 'allow' || name === 'disallow') {
      open = false;
      if (value.trim()) groups.at(-1)?.rules.push({ allow: name === 'allow', path: value.trim() });
    }
  }
  const own = groups.filter((g) => g.agents.includes(AGENT));
  const chosen = own.length ? own : groups.filter((g) => g.agents.includes('*'));
  let best = { allow: true, length: -1 };
  for (const rule of chosen.flatMap((g) => g.rules)) {
    const length = rule.path.length;
    if (!matches(rule.path, path)) continue;
    if (length > best.length || (length === best.length && rule.allow)) best = { allow: rule.allow, length };
  }
  return best.allow;
}
