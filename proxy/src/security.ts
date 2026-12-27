export interface OriginValidationResult {
  readonly ok: boolean;
  readonly origin?: string;
  readonly reason?: string;
}

export interface TargetOriginValidationOptions {
  readonly allowLoopbackDev: boolean;
}

export interface TargetOriginValidationResult {
  readonly ok: boolean;
  readonly normalizedOrigin?: string;
  readonly reason?: string;
}

export interface UpstreamPathValidationResult {
  readonly ok: boolean;
  readonly normalizedPath?: string;
  readonly reason?: string;
}

export interface ProxyRequestPayload {
  readonly targetOrigin: string;
  readonly upstreamPath: string;
  readonly providerProtocol: string;
  readonly body: Readonly<Record<string, unknown>>;
}

export type PayloadValidationResult =
  | { readonly ok: true; readonly payload: ProxyRequestPayload }
  | { readonly ok: false; readonly status: 400 | 413; readonly code: string; readonly message: string };

export const DEFAULT_MAX_BODY_BYTES = 256 * 1024; // 256 KiB

const ALLOWED_PAYLOAD_KEYS = new Set<string>([
  "targetOrigin",
  "upstreamPath",
  "providerProtocol",
  "body",
]);

/**
 * Parses comma-separated ALLOWED_ORIGINS into a strict Set of normalized origins.
 * Wildcard "*" or entries with path/query/fragment/userinfo are rejected.
 */
export function parseAllowedOrigins(raw: string | undefined): ReadonlySet<string> {
  const allowed = new Set<string>();
  if (!raw) {
    return allowed;
  }

  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === "*") {
      continue;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        continue;
      }
      if (parsed.username || parsed.password || parsed.search || parsed.hash) {
        continue;
      }
      if (trimmed !== parsed.origin) {
        continue;
      }
      allowed.add(parsed.origin);
    } catch {
      // Ignore malformed origin entries.
    }
  }

  return allowed;
}

/**
 * Validates the request Origin header against an exact allowlist.
 */
export function validateCorsOrigin(
  originHeader: string | null,
  allowedOrigins: ReadonlySet<string>,
): OriginValidationResult {
  if (!originHeader) {
    return { ok: false, reason: "Missing Origin header." };
  }
  const trimmed = originHeader.trim();
  if (!trimmed || trimmed === "null" || trimmed === "*") {
    return { ok: false, reason: "Origin header is not allowed." };
  }
  if (!allowedOrigins.has(trimmed)) {
    return { ok: false, reason: "Origin is not in the configured allowlist." };
  }
  return { ok: true, origin: trimmed };
}

/**
 * Constant-time UTF-8 string comparison to prevent timing side-channels on proxy tokens.
 */
export function timingSafeEqualString(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const byteA = i < a.length ? (a[i] ?? 0) : 0;
    const byteB = i < b.length ? (b[i] ?? 0) : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

function parseIpv4Octets(hostname: string): readonly [number, number, number, number] | null {
  const parts = hostname.split(".");
  if (parts.length !== 4) {
    return null;
  }
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      return null;
    }
    octets.push(value);
  }
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

function isBlockedIpv4(octets: readonly [number, number, number, number], allowLoopbackExact: boolean): boolean {
  const [a, b, c, d] = octets;

  // 127.0.0.0/8 loopback
  if (a === 127) {
    if (allowLoopbackExact && a === 127 && b === 0 && c === 0 && d === 1) {
      return false;
    }
    return true;
  }

  // 0.0.0.0/8 unspecified / current network
  if (a === 0) return true;
  // 10.0.0.0/8 RFC1918 private
  if (a === 10) return true;
  // 100.64.0.0/10 CGNAT
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 169.254.0.0/16 link-local & cloud metadata (169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 RFC1918 private
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16 RFC1918 private
  if (a === 192 && b === 168) return true;
  // 224.0.0.0/4 multicast and 240.0.0.0/4 reserved
  if (a >= 224) return true;

  return false;
}

function expandIpv6(address: string): readonly number[] | null {
  const lower = address.toLowerCase();
  // Strip zone index if any (and reject it later)
  if (lower.includes("%")) {
    return null;
  }

  // Handle dotted-quad IPv4 suffix if present (e.g. ::ffff:127.0.0.1)
  let normalized = lower;
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes(".")) {
    const ipv4 = parseIpv4Octets(normalized.slice(lastColon + 1));
    if (!ipv4) return null;
    const hi = ((ipv4[0] << 8) | ipv4[1]).toString(16);
    const lo = ((ipv4[2] << 8) | ipv4[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = normalized.split("::");
  if (doubleColonParts.length > 2) {
    return null;
  }

  const left = doubleColonParts[0] ? doubleColonParts[0].split(":") : [];
  const right = doubleColonParts.length === 2 && doubleColonParts[1] ? doubleColonParts[1].split(":") : [];

  if (doubleColonParts.length === 1 && left.length !== 8) {
    return null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 0) {
    return null;
  }

  const groups: string[] = [
    ...left,
    ...Array<string>(missing).fill("0"),
    ...right,
  ];
  if (groups.length !== 8) {
    return null;
  }

  const values: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) {
      return null;
    }
    values.push(parseInt(group, 16));
  }
  return values;
}

function isBlockedIpv6(hostname: string): boolean {
  const inner = hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;
  const groups = expandIpv6(inner);
  if (!groups) {
    // Unparseable IPv6 literal: fail closed.
    return true;
  }

  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number, number, number, number, number, number, number, number,
  ];

  // :: (unspecified) or ::1 (loopback)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0) {
    if (g7 === 0 || g7 === 1) {
      return true;
    }
  }

  // IPv4-mapped IPv6 ::ffff:0:0/96
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    const octets: readonly [number, number, number, number] = [
      (g6 >> 8) & 0xff,
      g6 & 0xff,
      (g7 >> 8) & 0xff,
      g7 & 0xff,
    ];
    return isBlockedIpv4(octets, false);
  }

  // fc00::/7 (Unique Local Address: fc00..fdff)
  if ((g0 & 0xfe00) === 0xfc00) {
    return true;
  }

  // fe80::/10 (Link-Local: fe80..febf)
  if ((g0 & 0xffc0) === 0xfe80) {
    return true;
  }

  // ff00::/8 (Multicast)
  if ((g0 & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

/**
 * Validates an upstream target origin with SSRF protections:
 * - Enforces https: (allows http://127.0.0.1 and http://localhost only when allowLoopbackDev is true)
 * - Rejects userinfo, query, fragment, and path
 * - Blocks private, loopback, link-local, metadata, and IPv4-mapped IPv6 addresses
 */
export function validateTargetOrigin(
  rawOrigin: string,
  options: TargetOriginValidationOptions,
): TargetOriginValidationResult {
  if (typeof rawOrigin !== "string" || rawOrigin.length === 0 || rawOrigin !== rawOrigin.trim()) {
    return { ok: false, reason: "targetOrigin must be a non-empty origin string without whitespace." };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return { ok: false, reason: "targetOrigin is not a valid URL." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: "targetOrigin must not contain userinfo." };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, reason: "targetOrigin must not contain query or fragment." };
  }
  if (rawOrigin !== parsed.origin) {
    return { ok: false, reason: "targetOrigin must be an exact origin without path or trailing slash." };
  }

  const hostname = parsed.hostname.toLowerCase();
  const isAllowedDevLoopbackHost =
    options.allowLoopbackDev && (hostname === "127.0.0.1" || hostname === "localhost");

  if (parsed.protocol === "http:") {
    if (!isAllowedDevLoopbackHost) {
      return { ok: false, reason: "Only HTTPS target origins are allowed." };
    }
  } else if (parsed.protocol !== "https:") {
    return { ok: false, reason: "Unsupported targetOrigin protocol." };
  }

  // Block localhost / *.localhost unless explicitly permitted in loopback dev mode
  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    if (!isAllowedDevLoopbackHost) {
      return { ok: false, reason: "Loopback targetOrigin is not allowed." };
    }
    return { ok: true, normalizedOrigin: parsed.origin };
  }

  // Block cloud metadata internal domains
  if (hostname === "metadata.google.internal" || hostname.endsWith(".internal")) {
    return { ok: false, reason: "Internal hostnames are not allowed." };
  }

  // IPv6 literal check
  if (hostname.startsWith("[") || hostname.includes(":")) {
    if (isBlockedIpv6(hostname)) {
      return { ok: false, reason: "Private, loopback, or link-local IPv6 targetOrigin is not allowed." };
    }
    return { ok: true, normalizedOrigin: parsed.origin };
  }

  // IPv4 literal check (WHATWG URL normalizes decimal/octal/hex IPv4 into dotted-quad)
  const ipv4 = parseIpv4Octets(hostname);
  if (ipv4) {
    if (isBlockedIpv4(ipv4, isAllowedDevLoopbackHost)) {
      return { ok: false, reason: "Private, loopback, or link-local IPv4 targetOrigin is not allowed." };
    }
  }

  return { ok: true, normalizedOrigin: parsed.origin };
}

/**
 * Validates upstreamPath against path-traversal tricks and route-allowed prefixes.
 */
export function validateUpstreamPath(
  rawPath: string,
  allowedPathPrefixes: readonly string[],
): UpstreamPathValidationResult {
  if (typeof rawPath !== "string" || rawPath.length === 0) {
    return { ok: false, reason: "upstreamPath must be a non-empty string." };
  }
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) {
    return { ok: false, reason: "upstreamPath must start with a single '/'." };
  }
  if (/[?#\\\s\u0000-\u001f\u007f]/.test(rawPath)) {
    return { ok: false, reason: "upstreamPath contains forbidden characters." };
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return { ok: false, reason: "upstreamPath contains invalid percent-encoding." };
  }

  if (/[?#\\\s\u0000-\u001f\u007f]/.test(decoded)) {
    return { ok: false, reason: "Decoded upstreamPath contains forbidden characters." };
  }

  const rawSegments = rawPath.split("/");
  const decodedSegments = decoded.split("/");
  for (const segment of [...rawSegments, ...decodedSegments]) {
    if (segment === "." || segment === "..") {
      return { ok: false, reason: "upstreamPath must not contain dot segments." };
    }
  }

  const matchesPrefix = allowedPathPrefixes.some((prefix) => {
    if (prefix.endsWith("/")) {
      return rawPath.startsWith(prefix) && rawPath.length > prefix.length;
    }
    return rawPath === prefix || rawPath.startsWith(`${prefix}/`);
  });

  if (!matchesPrefix) {
    return { ok: false, reason: "upstreamPath is not permitted for this route." };
  }

  return { ok: true, normalizedPath: rawPath };
}

/**
 * Reads the request body up to maxBytes, parses JSON, and enforces the strict 4-field ADR-005 schema.
 */
export async function readAndValidateProxyPayload(
  request: Request,
  maxBytes: number = DEFAULT_MAX_BODY_BYTES,
): Promise<PayloadValidationResult> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        code: "payload_too_large",
        message: `Request body exceeds the ${maxBytes}-byte limit.`,
      };
    }
  }

  let rawText: string;
  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel();
            return {
              ok: false,
              status: 413,
              code: "payload_too_large",
              message: `Request body exceeds the ${maxBytes}-byte limit.`,
            };
          }
          chunks.push(value);
        }
      }
    } catch {
      return {
        ok: false,
        status: 400,
        code: "invalid_request",
        message: "Failed to read request body.",
      };
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    rawText = new TextDecoder().decode(merged);
  } else {
    rawText = "";
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      status: 400,
      code: "invalid_request",
      message: "Request body must be valid JSON.",
    };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      status: 400,
      code: "invalid_request",
      message: "Request body must be a JSON object.",
    };
  }

  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record);
  for (const key of keys) {
    if (!ALLOWED_PAYLOAD_KEYS.has(key)) {
      return {
        ok: false,
        status: 400,
        code: "invalid_request",
        message: `Unexpected field '${key}' in request payload.`,
      };
    }
  }

  for (const requiredKey of ALLOWED_PAYLOAD_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(record, requiredKey)) {
      return {
        ok: false,
        status: 400,
        code: "invalid_request",
        message: `Missing required field '${requiredKey}' in request payload.`,
      };
    }
  }

  const { targetOrigin, upstreamPath, providerProtocol, body } = record;
  if (typeof targetOrigin !== "string" || targetOrigin.length === 0) {
    return {
      ok: false,
      status: 400,
      code: "invalid_request",
      message: "Field 'targetOrigin' must be a non-empty string.",
    };
  }
  if (typeof upstreamPath !== "string" || upstreamPath.length === 0) {
    return {
      ok: false,
      status: 400,
      code: "invalid_request",
      message: "Field 'upstreamPath' must be a non-empty string.",
    };
  }
  if (typeof providerProtocol !== "string" || providerProtocol.length === 0) {
    return {
      ok: false,
      status: 400,
      code: "invalid_request",
      message: "Field 'providerProtocol' must be a non-empty string.",
    };
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return {
      ok: false,
      status: 400,
      code: "invalid_request",
      message: "Field 'body' must be a JSON object.",
    };
  }

  return {
    ok: true,
    payload: {
      targetOrigin,
      upstreamPath,
      providerProtocol,
      body: body as Readonly<Record<string, unknown>>,
    },
  };
}
