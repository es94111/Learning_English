import { promises as dns } from 'node:dns';
import https from 'node:https';

const MAX_CIMD_BYTES = 64 * 1024;
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1']);

export class CimdError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CimdError';
    this.code = code;
  }
}

function ipv4ToInt(address) {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = (value << 8) | n;
  }
  return value >>> 0;
}

// CIDR blocklist covering RFC 1918 / CGNAT / loopback / link-local
// (including the 169.254.169.254 cloud metadata address) / documentation /
// multicast / reserved ranges.
const IPV4_BLOCKED = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
].map(([base, bits]) => [ipv4ToInt(base), bits]);

function isPublicIpv4(address) {
  const value = ipv4ToInt(address);
  if (value === null) return false;
  return !IPV4_BLOCKED.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (value & mask) === (base & mask);
  });
}

// Parses any valid textual IPv6 form (incl. "::" compression and embedded
// IPv4) into a 128-bit BigInt so ranges can be checked with bit shifts
// instead of fragile string/regex matching.
function ipv6ToBigInt(address) {
  const zoneIndex = address.indexOf('%');
  const withoutZone = zoneIndex === -1 ? address : address.slice(0, zoneIndex);
  const doubleColonIndex = withoutZone.indexOf('::');
  const headText =
    doubleColonIndex === -1 ? withoutZone : withoutZone.slice(0, doubleColonIndex);
  const tailText =
    doubleColonIndex === -1 ? '' : withoutZone.slice(doubleColonIndex + 2);

  function expand(parts) {
    if (!parts.length) return [];
    const last = parts[parts.length - 1];
    if (!last.includes('.')) return parts;
    const octets = last.split('.').map(Number);
    if (
      octets.length !== 4 ||
      octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
    ) {
      return null;
    }
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    return [...parts.slice(0, -1), hi, lo];
  }

  const headParts = expand(headText ? headText.split(':') : []);
  const tailParts = expand(tailText ? tailText.split(':') : []);
  if (headParts === null || tailParts === null) return null;

  let groups;
  if (doubleColonIndex === -1) {
    if (headParts.length !== 8) return null;
    groups = headParts;
  } else {
    const missing = 8 - (headParts.length + tailParts.length);
    if (missing < 0) return null;
    groups = [...headParts, ...Array(missing).fill('0'), ...tailParts];
  }
  if (groups.length !== 8) return null;

  let result = 0n;
  for (const group of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
    result = (result << 16n) | BigInt(Number.parseInt(group, 16));
  }
  return result;
}

function prefixToBigInt(base, bits) {
  const value = ipv6ToBigInt(base);
  return value >> BigInt(128 - bits);
}

// Loopback/unspecified/link-local/unique-local/multicast, plus tunneling
// mechanisms (Teredo, 6to4, NAT64) that can be abused to reach addresses a
// plain IPv6 range check wouldn't catch.
const IPV6_BLOCKED_PREFIXES = [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001::', 32],
  ['2001:2::', 48],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
].map(([base, bits]) => [prefixToBigInt(base, bits), bits]);

const IPV4_MAPPED_PREFIX = ipv6ToBigInt('::ffff:0:0') >> 32n;

function isPublicIpv6(address) {
  const value = ipv6ToBigInt(address);
  if (value === null) return false;
  if (value >> 32n === IPV4_MAPPED_PREFIX) {
    const v4 = Number(value & 0xffffffffn);
    const dotted = [24, 16, 8, 0].map((shift) => (v4 >>> shift) & 0xff).join('.');
    return isPublicIpv4(dotted);
  }
  return !IPV6_BLOCKED_PREFIXES.some(
    ([base, bits]) => value >> BigInt(128 - bits) === base,
  );
}

function isPublicAddress({ address, family }) {
  return family === 4 ? isPublicIpv4(address) : isPublicIpv6(address);
}

export function validateClientMetadataDocument(clientId, doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new CimdError('cimd_invalid_document', 'client metadata document 格式不正確');
  }
  if (doc.client_id !== clientId) {
    throw new CimdError('cimd_client_id_mismatch', 'client_id 與文件內容不符');
  }
  if (typeof doc.client_name !== 'string' || !doc.client_name.trim()) {
    throw new CimdError('cimd_invalid_document', 'client metadata document 缺少 client_name');
  }
  if (!Array.isArray(doc.redirect_uris) || !doc.redirect_uris.length) {
    throw new CimdError('cimd_invalid_document', 'client metadata document 缺少 redirect_uris');
  }
  for (const redirectUri of doc.redirect_uris) {
    let parsed;
    try {
      parsed = typeof redirectUri === 'string' ? new URL(redirectUri) : null;
    } catch {
      parsed = null;
    }
    if (!parsed) {
      throw new CimdError('cimd_invalid_document', 'redirect_uris 內含無效 URL');
    }
    const loopback = LOOPBACK_HOSTNAMES.has(parsed.hostname);
    if (parsed.protocol !== 'https:' && !loopback) {
      throw new CimdError('cimd_invalid_document', 'redirect_uris 必須是 https 或 loopback URL');
    }
  }
  if ('client_secret' in doc || 'client_secret_expires_at' in doc) {
    throw new CimdError('cimd_invalid_document', 'CIMD client 不可包含 client_secret（必須是 public client）');
  }
}

// Fetches a Client ID Metadata Document from an untrusted, caller-supplied
// HTTPS URL. This is an SSRF surface: DNS is resolved and filtered to
// public addresses here, then the *same* resolved address is pinned for
// the actual TLS connection (defends against DNS-rebinding TOCTOU). The
// `lookup` callback below deliberately handles both the single-address and
// `options.all` array calling conventions — Node's Happy Eyeballs
// (RFC 8305) support invokes it with `options.all: true` for any
// dual-stack host and expects an array back; returning the old
// single-value shape there throws `ERR_INVALID_IP_ADDRESS` deep inside
// `net.js` for every dual-stack CIMD host (see references/oauth-pitfalls.md
// in the mcp-server-setup skill).
export async function fetchClientMetadataDocument(clientId, { timeoutMs = 5000 } = {}) {
  const parsed = new URL(clientId);
  if (parsed.protocol !== 'https:') {
    throw new CimdError('cimd_invalid_url', 'client_id 必須是 https URL');
  }
  if (!parsed.pathname || parsed.pathname === '/') {
    throw new CimdError('cimd_invalid_url', 'client_id URL 必須包含路徑');
  }

  const resolved = await dns.lookup(parsed.hostname, { all: true, verbatim: true });
  const publicAddresses = resolved.filter(isPublicAddress);
  if (!publicAddresses.length) {
    throw new CimdError('cimd_unreachable', '無法解析 client_id 主機的公開位址');
  }
  const selected = [...publicAddresses].sort((a, b) => a.family - b.family)[0];

  const body = await new Promise((resolve, reject) => {
    const request = https.request(
      {
        hostname: parsed.hostname,
        servername: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: { accept: 'application/json' },
        timeout: timeoutMs,
        lookup: (_hostname, options, callback) => {
          if (options && typeof options === 'object' && options.all) {
            callback(null, [{ address: selected.address, family: selected.family }]);
            return;
          }
          callback(null, selected.address, selected.family);
        },
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          reject(
            new CimdError(
              'cimd_fetch_failed',
              `client metadata document 回應 HTTP ${response.statusCode}`,
            ),
          );
          return;
        }
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_CIMD_BYTES) {
            reject(new CimdError('cimd_too_large', 'client metadata document 過大'));
            request.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      },
    );
    request.on('timeout', () => request.destroy(new CimdError('cimd_timeout', '連線逾時')));
    request.on('error', (error) => {
      reject(error instanceof CimdError ? error : new CimdError('cimd_fetch_failed', error.message));
    });
    request.end();
  });

  let doc;
  try {
    doc = JSON.parse(body);
  } catch {
    throw new CimdError('cimd_invalid_document', 'client metadata document 不是合法 JSON');
  }
  validateClientMetadataDocument(clientId, doc);
  return doc;
}

export const _internal = { isPublicIpv4, isPublicIpv6 };
