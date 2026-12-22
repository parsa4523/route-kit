/**
 * Tiny allowlisted CORS proxy for the two venues that do not send browser CORS
 * headers (Wallex allows only its own origin, Pingi sends none).
 *
 * The Worker never parses or buffers upstream payloads: it streams the upstream
 * body straight through, so CPU time stays far below the Workers Free limit.
 */

export interface ProxyRule {
  host: string;
  /** Exact pathnames that may be proxied for this host. */
  paths: readonly string[];
  /** Edge cache TTL for successful upstream responses. */
  ttlSeconds: number;
}

export const PROXY_RULES: readonly ProxyRule[] = [
  {
    host: "api.wallex.ir",
    paths: ["/v1/markets", "/v1/depth"],
    ttlSeconds: 10,
  },
  {
    host: "pingi.co",
    paths: ["/coins", "/fee"],
    ttlSeconds: 30,
  },
] as const;

export type ProxyFetch = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

interface UpstreamRequestInit extends RequestInit {
  cf?: { cacheTtl: number; cacheEverything: boolean };
}

const ALLOWED_METHODS = "GET, HEAD, OPTIONS";
const DEFAULT_ALLOWED_HEADERS = "Accept, Content-Type";
const PREFLIGHT_MAX_AGE_SECONDS = "86400";
const UPSTREAM_USER_AGENT = "route-kit-proxy/1.0";
const UPSTREAM_ACCEPT = "application/json, text/html;q=0.9";

const buildCorsHeaders = (request: Request): Headers => {
  const headers = new Headers();
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", ALLOWED_METHODS);
  headers.set(
    "Access-Control-Allow-Headers",
    request.headers.get("Access-Control-Request-Headers") ??
      DEFAULT_ALLOWED_HEADERS
  );
  headers.set("Access-Control-Max-Age", PREFLIGHT_MAX_AGE_SECONDS);
  return headers;
};

const jsonResponse = (
  request: Request,
  body: Record<string, unknown>,
  status: number
): Response => {
  const headers = buildCorsHeaders(request);
  headers.set("Cache-Control", "no-store");
  return Response.json(body, { status, headers });
};

const resolveRule = (target: URL): ProxyRule | undefined =>
  PROXY_RULES.find(
    (rule) =>
      rule.host === target.hostname && rule.paths.includes(target.pathname)
  );

const parseTarget = (raw: string): URL | null => {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) {
      return null;
    }
    if (url.port !== "") {
      return null;
    }
    return url;
  } catch {
    return null;
  }
};

const describeService = (request: Request): Response =>
  jsonResponse(
    request,
    {
      name: "route-kit-proxy",
      usage: "GET /?url=<encoded https upstream URL>",
      allowed: PROXY_RULES.map((rule) => ({
        host: rule.host,
        paths: rule.paths,
      })),
    },
    200
  );

const streamUpstream = async (
  request: Request,
  target: URL,
  rule: ProxyRule,
  fetchFn: ProxyFetch
): Promise<Response> => {
  const init: UpstreamRequestInit = {
    method: request.method,
    redirect: "manual",
    headers: {
      Accept: request.headers.get("Accept") ?? UPSTREAM_ACCEPT,
      "User-Agent": UPSTREAM_USER_AGENT,
    },
    cf: { cacheTtl: rule.ttlSeconds, cacheEverything: true },
  };

  let upstream: Response;
  try {
    upstream = await fetchFn(target.toString(), init);
  } catch {
    return jsonResponse(
      request,
      {
        error: "UPSTREAM_UNREACHABLE",
        message: `Could not reach ${rule.host}`,
      },
      502
    );
  }

  const isRedirect = upstream.status >= 300 && upstream.status < 400;
  if (isRedirect) {
    return jsonResponse(
      request,
      {
        error: "UPSTREAM_REDIRECT",
        message: "Upstream redirects are not followed",
      },
      502
    );
  }

  const headers = buildCorsHeaders(request);
  const contentType = upstream.headers.get("Content-Type");
  if (contentType) {
    headers.set("Content-Type", contentType);
  }
  headers.set(
    "Cache-Control",
    upstream.ok ? `public, max-age=${rule.ttlSeconds}` : "no-store"
  );

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
};

export const handleProxyRequest = async (
  request: Request,
  fetchFn: ProxyFetch = fetch
): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildCorsHeaders(request),
    });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse(
      request,
      { error: "METHOD_NOT_ALLOWED", message: "Only GET is supported" },
      405
    );
  }

  const requestUrl = new URL(request.url);
  const rawTarget = requestUrl.searchParams.get("url");

  if (rawTarget === null) {
    if (requestUrl.pathname === "/") {
      return describeService(request);
    }
    return jsonResponse(
      request,
      { error: "MISSING_URL", message: "Missing ?url= query parameter" },
      400
    );
  }

  const target = parseTarget(rawTarget);
  if (!target) {
    return jsonResponse(
      request,
      { error: "INVALID_URL", message: "url must be a plain https URL" },
      400
    );
  }

  const rule = resolveRule(target);
  if (!rule) {
    return jsonResponse(
      request,
      { error: "FORBIDDEN_TARGET", message: "Target is not on the allowlist" },
      403
    );
  }

  return await streamUpstream(request, target, rule, fetchFn);
};
