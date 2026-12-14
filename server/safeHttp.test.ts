import { describe, expect, it } from 'vitest';
import { isBlockedAddress, parseSafeBaseUrl } from './safeHttp';

describe('isBlockedAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1'])(
    'blocks %s',
    (ip) => expect(isBlockedAddress(ip)).toBe(true)
  );
  // the same blocked addresses in other notations
  it.each([
    '::ffff:7f00:1',
    '0:0:0:0:0:ffff:7f00:1',
    '::ffff:7f00:0001',
    '::127.0.0.1',
    '0177.0.0.1', // octal
    '0x7f.0.0.1', // hex
    '0x7f000001', // hex, single number
    '2130706433', // decimal, single number
    '127.1', // short form
    '127.0.1',
    'fe80::1%eth0',
    'ff02::1',
    'fd12:3456:789a::1',
    '[::1]',
    '::',
    '0:0:0:0:0:0:0:0',
    '2002:7f00:1::', // 6to4 around 127.0.0.1
    '64:ff9b::7f00:1', // NAT64 around 127.0.0.1
    'fec0::1', // site-local, deprecated
    'fec0:0:0:1::1',
    '64:ff9b:1::7f00:1', // local-use NAT64
    '64:ff9b:1::808:808',
  ])('blocks %s', (ip) => expect(isBlockedAddress(ip)).toBe(true));
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111'])('allows %s', (ip) =>
    expect(isBlockedAddress(ip)).toBe(false)
  );
  it.each([
    '::ffff:8.8.8.8',
    '::ffff:808:808',
    '0:0:0:0:0:ffff:808:808',
    '2001:4860:4860::8888',
    '134744072', // 8.8.8.8 as a single decimal number
    '0x08080808',
    '8.8.2056', // short form of 8.8.8.8
    '2002:808:808::', // 6to4 around 8.8.8.8
    '64:ff9b::808:808', // NAT64 around 8.8.8.8
  ])('allows %s', (ip) => expect(isBlockedAddress(ip)).toBe(false));
});

describe('parseSafeBaseUrl', () => {
  it('accepts a plain https domain and strips query and hash', () => {
    expect(parseSafeBaseUrl('https://translate.example.com/?a=1#x').href).toBe('https://translate.example.com/');
  });
  it.each([
    'http://translate.example.com',
    'https://user:pw@translate.example.com',
    'https://translate.example.com:8443',
    'https://127.0.0.1',
    'https://[::1]',
    'ftp://example.com',
    'not a url',
    '',
  ])('rejects %s', (u) => expect(() => parseSafeBaseUrl(u)).toThrow());
});
