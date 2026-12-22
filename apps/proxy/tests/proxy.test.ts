import { describe, expect, it } from "bun:test";

import { handleProxyRequest } from "../src/proxy";
import type { ProxyFetch } from "../src/proxy";

const PROXY_ORIGIN = "https://proxy.test";

const buildRequest = (target: string | null, init?: RequestInit): Request => {
  const url = new URL(PROXY_ORIGIN);
  if (target !== null) {
    url.searchParams.set("url", target);
  }
  return new Request(url.toString(), init);
};

const okFetch =
  (calls: string[], body = '{"ok":true}'): ProxyFetch =>
  (input) => {
    calls.push(input);
    return Promise.resolve(
      new Response(body, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
  };

const failingFetch: ProxyFetch = () =>
  Promise.reject(new Error("network down"));

describe("CORS proxy worker", () => {
  it("answers preflight requests with permissive CORS headers", async () => {
    const res = await handleProxyRequest(
      buildRequest(null, { method: "OPTIONS" })
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods")).toContain("GET");
  });

  it("describes itself at the root path", async () => {
    const res = await handleProxyRequest(buildRequest(null));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { name: string };
    expect(body.name).toBe("route-kit-proxy");
  });

  it("streams allowlisted upstream responses with CORS and cache headers", async () => {
    const calls: string[] = [];
    const res = await handleProxyRequest(
      buildRequest("https://api.wallex.ir/v1/depth?symbol=USDTTMN"),
      okFetch(calls)
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("cache-control")).toBe("public, max-age=10");
    expect(await res.text()).toBe('{"ok":true}');
    expect(calls).toEqual(["https://api.wallex.ir/v1/depth?symbol=USDTTMN"]);
  });

  it("no longer proxies Pingi, whose JSON API already allows browser CORS", async () => {
    const calls: string[] = [];
    const res = await handleProxyRequest(
      buildRequest("https://pingi.co/coins"),
      okFetch(calls)
    );
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("rejects hosts that are not on the allowlist", async () => {
    const calls: string[] = [];
    const res = await handleProxyRequest(
      buildRequest("https://example.com/v1/markets"),
      okFetch(calls)
    );
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("rejects allowlisted hosts with disallowed paths", async () => {
    const calls: string[] = [];
    const res = await handleProxyRequest(
      buildRequest("https://api.wallex.ir/v1/account/balances"),
      okFetch(calls)
    );
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("rejects non-https, credentialed and malformed targets", async () => {
    const calls: string[] = [];
    const targets = [
      "http://api.wallex.ir/v1/markets",
      "https://user:pw@api.wallex.ir/v1/markets",
      "https://api.wallex.ir:8443/v1/markets",
      "not a url",
    ];
    const responses = await Promise.all(
      targets.map((target) =>
        handleProxyRequest(buildRequest(target), okFetch(calls))
      )
    );
    for (const res of responses) {
      expect(res.status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("requires the url query parameter outside the root path", async () => {
    const res = await handleProxyRequest(
      new Request(`${PROXY_ORIGIN}/anything`)
    );
    expect(res.status).toBe(400);
  });

  it("rejects non-GET methods", async () => {
    const res = await handleProxyRequest(
      buildRequest("https://api.wallex.ir/v1/markets", { method: "POST" })
    );
    expect(res.status).toBe(405);
  });

  it("does not cache or follow upstream failures", async () => {
    const res = await handleProxyRequest(
      buildRequest("https://api.wallex.ir/v1/markets"),
      () => Promise.resolve(new Response("denied", { status: 403 }))
    );
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");

    const redirect = await handleProxyRequest(
      buildRequest("https://api.wallex.ir/v1/markets"),
      () =>
        Promise.resolve(
          new Response(null, {
            status: 302,
            headers: { Location: "https://evil.example" },
          })
        )
    );
    expect(redirect.status).toBe(502);
  });

  it("returns 502 when the upstream is unreachable", async () => {
    const res = await handleProxyRequest(
      buildRequest("https://api.wallex.ir/v1/depth?symbol=USDTTMN"),
      failingFetch
    );
    expect(res.status).toBe(502);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});
