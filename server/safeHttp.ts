// Outbound HTTPS to a user-supplied host (e.g. a self-hosted LibreTranslate). Because the host comes from the
// user, every connection is checked so the server cannot be pointed at internal services (SSRF):
//  - https only, no credentials in the URL, standard ports only
//  - the address is validated at connect time (not just before), which also defeats DNS rebinding
//  - redirects are not followed and the response size is capped
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';

const MAX_RESPONSE_BYTES = 1_000_000;

/** Bytes of any IPv4 notation (dotted, octal, hex, integer, short form), or null. */
function parseIPv4Bytes(input: string): number[] | null {
  const parts = input.split('.');
  if (parts.length === 0 || parts.length > 4) return null;
  const numbers: number[] = [];
  for (const part of parts) {
    if (!/^(0x[0-9a-f]+|\d+)$/i.test(part)) return null;
    const value = part.toLowerCase().startsWith('0x')
      ? parseInt(part.slice(2), 16)
      : part.length > 1 && part.startsWith('0')
        ? parseInt(part.slice(1), 8) // 0177 is octal for 127
        : parseInt(part, 10);
    if (!Number.isFinite(value) || value < 0) return null;
    numbers.push(value);
  }
  const last = numbers.pop() as number;
  if (numbers.some((n) => n > 255)) return null;
  const free = 4 - numbers.length; // bytes the last number has to fill
  if (last >= 256 ** free) return null;
  const bytes = [...numbers];
  for (let i = free - 1; i >= 0; i--) bytes.push(Math.floor(last / 256 ** i) % 256);
  return bytes;
}

/** Bytes of any IPv6 notation (compressed, expanded, zone id, embedded IPv4), or null. */
function parseIPv6Bytes(input: string): number[] | null {
  let text = input;
  const zone = text.indexOf('%');
  if (zone >= 0) text = text.slice(0, zone);
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1);
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const groupsOf = (part: string): number[] | null => {
    if (part === '') return [];
    const groups: number[] = [];
    for (const group of part.split(':')) {
      if (group.includes('.')) {
        const v4 = parseIPv4Bytes(group);
        if (!v4) return null;
        groups.push(v4[0] * 256 + v4[1], v4[2] * 256 + v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(group)) return null;
        groups.push(parseInt(group, 16));
      }
    }
    return groups;
  };
  const head = groupsOf(halves[0]);
  if (!head) return null;
  const tail = halves.length === 2 ? groupsOf(halves[1]) : [];
  if (!tail) return null;
  const given = head.length + tail.length;
  if (halves.length === 2 ? given > 7 : given !== 8) return null;
  const groups = halves.length === 2 ? [...head, ...new Array(8 - given).fill(0), ...tail] : head;
  const bytes: number[] = [];
  for (const group of groups) bytes.push(Math.floor(group / 256), group % 256);
  return bytes;
}

/** True for every address a server-side request must not reach, whatever notation it arrives in. */
export function isBlockedAddress(address: string): boolean {
  const v4 = parseIPv4Bytes(address);
  if (v4) {
    const [a, b] = v4;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
      (a === 169 && b === 254) || // link-local, cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224 // multicast and reserved
    );
  }
  const v6 = parseIPv6Bytes(address);
  if (!v6) return true; // not an IP at all: refuse
  const mapped = v6.slice(0, 10).every((byte) => byte === 0) && v6[10] === 0xff && v6[11] === 0xff; // ::ffff:a.b.c.d
  const compatible = v6.slice(0, 12).every((byte) => byte === 0); // ::a.b.c.d, and :: / ::1
  if (mapped || compatible) return isBlockedAddress(v6.slice(12).join('.'));
  if (v6[0] === 0x20 && v6[1] === 0x02) return isBlockedAddress(v6.slice(2, 6).join('.')); // 2002::/16 6to4 carries an IPv4 address
  if (v6[0] === 0x00 && v6[1] === 0x64 && v6[2] === 0xff && v6[3] === 0x9b && v6[4] === 0x00 && v6[5] === 0x01) {
    return true; // 64:ff9b:1::/48 local-use NAT64
  }
  if (v6[0] === 0x00 && v6[1] === 0x64 && v6[2] === 0xff && v6[3] === 0x9b && v6.slice(4, 12).every((byte) => byte === 0)) {
    return isBlockedAddress(v6.slice(12).join('.')); // 64:ff9b::/96 NAT64 carries an IPv4 address
  }
  if (v6[0] === 0xfc || v6[0] === 0xfd) return true; // fc00::/7 unique local
  if (v6[0] === 0xfe && (v6[1] & 0xc0) === 0xc0) return true; // fec0::/10 site-local (deprecated)
  if (v6[0] === 0xfe && (v6[1] & 0xc0) === 0x80) return true; // fe80::/10 link-local
  return v6[0] === 0xff; // ff00::/8 multicast
}

/** Parses and validates the instance URL; returns a normalized base without trailing slash. */
export function parseSafeBaseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('عنوان الخادم غير صالح / Invalid server URL.');
  }
  if (url.protocol !== 'https:') throw new Error('يجب أن يبدأ العنوان بـ https / The server URL must use https.');
  if (url.username || url.password) throw new Error('لا تضع بيانات الدخول داخل العنوان / Do not put credentials in the URL.');
  if (url.port && url.port !== '443') throw new Error('المنفذ غير مسموح / Only the default HTTPS port is allowed.');
  if (net.isIP(url.hostname.replace(/^\[|\]$/g, ''))) {
    throw new Error('استخدم اسم نطاق بدل عنوان IP / Use a domain name, not an IP address.');
  }
  url.search = '';
  url.hash = '';
  return url;
}

const guardedLookup: typeof dns.lookup = ((hostname: string, options: unknown, callback: unknown) => {
  const cb = (typeof options === 'function' ? options : callback) as (
    err: NodeJS.ErrnoException | null,
    address?: string | dns.LookupAddress[],
    family?: number
  ) => void;
  dns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return cb(err);
    const list = addresses as dns.LookupAddress[];
    if (list.length === 0 || list.some((a) => isBlockedAddress(a.address))) {
      return cb(Object.assign(new Error('Address not allowed'), { code: 'EBLOCKED' }) as NodeJS.ErrnoException);
    }
    const wantsAll = typeof options === 'object' && options !== null && (options as { all?: boolean }).all;
    if (wantsAll) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}) as typeof dns.lookup;

function requestJson(
  base: URL,
  pathname: string,
  method: 'GET' | 'POST',
  body: unknown,
  timeoutMs: number
): Promise<{ status: number; json: unknown }> {
  const payload = method === 'POST' ? JSON.stringify(body) : undefined;
  const basePath = base.pathname.replace(/\/+$/, '');
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: 'https:',
        hostname: base.hostname,
        port: 443,
        path: `${basePath}${pathname}`,
        method,
        lookup: guardedLookup,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
          : { Accept: 'application/json' },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > MAX_RESPONSE_BYTES) {
            req.destroy(new Error('Response too large'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          let json: unknown = null;
          try {
            json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            // Non-JSON body: the caller treats it as a failure
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
      }
    );
    req.on('timeout', () => req.destroy(Object.assign(new Error('Timeout'), { name: 'TimeoutError' })));
    req.on('error', reject);
    req.end(payload);
  });
}

export function safeJsonPost(
  base: URL,
  pathname: string,
  body: unknown,
  timeoutMs = 15000
): Promise<{ status: number; json: unknown }> {
  return requestJson(base, pathname, 'POST', body, timeoutMs);
}

/** A GET on the same guarded connection, for the instance's own /languages and /frontend/settings. */
export function safeJsonGet(
  base: URL,
  pathname: string,
  timeoutMs = 15000
): Promise<{ status: number; json: unknown }> {
  return requestJson(base, pathname, 'GET', undefined, timeoutMs);
}
