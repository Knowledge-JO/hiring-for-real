import ipaddr from 'ipaddr.js';

/** The Express `trust proxy` setting: one IP or CIDR, or nobody. */
export function trustProxy(value: string | undefined): string | false {
  const proxy = value?.trim();
  if (!proxy) return false;
  if (!(proxy.includes('/') ? ipaddr.isValidCIDR(proxy) : ipaddr.isValid(proxy))) {
    throw new Error('TRUSTED_PROXY must be an IP address or a CIDR');
  }
  return proxy;
}
