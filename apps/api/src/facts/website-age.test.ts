import { describe, expect, it } from 'vitest';
import { registrationDate } from './website-age.js';

const reply = (eventDate: unknown, eventAction = 'registration') => ({
  events: [{ eventAction: 'last changed', eventDate: '2025-01-01T00:00:00Z' }, { eventAction, eventDate }],
});

describe('RDAP registration date', () => {
  it.each(['2014-03-09T10:11:12Z', '2014-03-09T10:11:12.5+02:00', '2014-03-09'])('reads %s', (written) => {
    expect(registrationDate(reply(written))?.getUTCFullYear()).toBe(2014);
  });

  it.each<[string, unknown]>([
    ['no events', {}],
    ['not an object', 'x'],
    ['no registration event', reply('2014-03-09', 'expiration')],
    ['a vague date', reply('2014')],
    ['words', reply('March 2014')],
    ['an impossible day', reply('2014-02-30T00:00:00Z')],
    ['a future date', reply('2999-01-01')],
    ['a placeholder', reply('1970-01-01T00:00:00Z')],
    ['a number', reply(1394359872)],
  ])('gives null for %s', (_name, value) => {
    expect(registrationDate(value)).toBeNull();
  });
});
