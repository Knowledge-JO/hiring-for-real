import ipaddr from 'ipaddr.js';

// Cloud platform addresses that look like ordinary public ones.
const EXTRA_BLOCKED = new Set(['168.63.129.16']);

/** True only for ordinary public unicast addresses. */
export function isPublicAddress(address: string): boolean {
  if (address.includes('%') || !ipaddr.isValid(address)) return false;
  const parsed = ipaddr.process(address); // turns IPv4-mapped IPv6 into IPv4
  if (parsed.range() !== 'unicast' || EXTRA_BLOCKED.has(parsed.toString())) return false;
  // IPv6 global unicast is 2000::/3 and nothing else.
  return parsed.kind() === 'ipv4' || parsed.match(ipaddr.parse('2000::'), 3);
}
