import { EventEmitter } from "node:events";
import http, { type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

type GuardModule = {
  DEFAULT_MAX_ACTIVE: number;
  LOG_INTERVAL_MS: number;
  parseMaxActive: (raw: unknown) => number;
  wrapListener: (
    listener: http.RequestListener,
    options?: {
      maxActive?: unknown;
      logIntervalMs?: number;
      log?: (line: string) => void;
    },
  ) => http.RequestListener & { dispose: () => void };
};

const require = createRequire(import.meta.url);
const guard = require("./overload-guard.cjs") as GuardModule;

const servers: Server[] = [];
const originalMaxActive = process.env.MAX_ACTIVE_EXPLORER_REQUESTS;

function createSlowServer(options?: { useServerOptions?: boolean }): {
  server: Server;
  url: () => string;
  releaseAll: () => void;
  waitForArrivals: (count: number) => Promise<void>;
  waitForCloses: (count: number) => Promise<void>;
} {
  const pending: Array<() => void> = [];
  const arrivalWaiters: Array<{ count: number; resolve: () => void }> = [];
  const closeWaiters: Array<{ count: number; resolve: () => void }> = [];
  let arrived = 0;
  let closed = 0;

  const listener: http.RequestListener = (req, res) => {
    const pathname = (req.url ?? "").split("?")[0] ?? "";
    if (!pathname.startsWith("/explorer/")) {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(`ok:${pathname}`);
      return;
    }

    arrived += 1;
    for (let i = arrivalWaiters.length - 1; i >= 0; i -= 1) {
      const waiter = arrivalWaiters[i]!;
      if (arrived >= waiter.count) {
        arrivalWaiters.splice(i, 1);
        waiter.resolve();
      }
    }

    let ended = false;
    const finish = () => {
      if (ended) return;
      ended = true;
      if (!res.destroyed && !res.writableEnded) {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end(`done:${pathname}`);
      }
    };
    pending.push(finish);

    res.once("close", () => {
      closed += 1;
      for (let i = closeWaiters.length - 1; i >= 0; i -= 1) {
        const waiter = closeWaiters[i]!;
        if (closed >= waiter.count) {
          closeWaiters.splice(i, 1);
          waiter.resolve();
        }
      }
    });
  };

  const server = options?.useServerOptions
    ? http.createServer({}, listener)
    : http.createServer(listener);
  servers.push(server);

  return {
    server,
    url: () => {
      const address = server.address() as AddressInfo;
      return `http://127.0.0.1:${address.port}`;
    },
    releaseAll: () => {
      while (pending.length > 0) {
        pending.shift()?.();
      }
    },
    waitForArrivals: (count) =>
      arrived >= count
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            arrivalWaiters.push({ count, resolve });
          }),
    waitForCloses: (count) =>
      closed >= count
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            closeWaiters.push({ count, resolve });
          }),
  };
}

async function listen(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
}

function sendRequest(
  baseUrl: string,
  path: string,
  method: "GET" | "HEAD" = "GET",
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(`${baseUrl}${path}`, { method, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

afterEach(async () => {
  vi.useRealTimers();
  if (originalMaxActive === undefined) {
    delete process.env.MAX_ACTIVE_EXPLORER_REQUESTS;
  } else {
    process.env.MAX_ACTIVE_EXPLORER_REQUESTS = originalMaxActive;
  }
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
});

describe("overload-guard", () => {
  it("answers 503 past the bound while active explorer requests finish", async () => {
    process.env.MAX_ACTIVE_EXPLORER_REQUESTS = "2";
    const fixture = createSlowServer();
    await listen(fixture.server);

    const first = sendRequest(fixture.url(), "/explorer/mainnet/txs/1");
    const second = sendRequest(fixture.url(), "/explorer/mainnet/txs/2");
    await fixture.waitForArrivals(2);

    const refusedGet = await sendRequest(fixture.url(), "/explorer/mainnet/txs/3");
    expect(refusedGet.status).toBe(503);
    expect(refusedGet.headers["retry-after"]).toBe("30");
    expect(refusedGet.headers["cache-control"]).toBe("no-store");
    expect(refusedGet.headers["content-type"]).toContain("text/html");
    expect(refusedGet.body.toLowerCase()).toContain("busy");

    const refusedHead = await sendRequest(
      fixture.url(),
      "/explorer/mainnet/txs/4",
      "HEAD",
    );
    expect(refusedHead.status).toBe(503);
    expect(refusedHead.headers["retry-after"]).toBe("30");
    expect(refusedHead.headers["cache-control"]).toBe("no-store");
    expect(refusedHead.body).toBe("");

    fixture.releaseAll();
    const [res1, res2] = await Promise.all([first, second]);
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    await fixture.waitForCloses(2);

    // Slots were released exactly once: a second wave enforces the same bound.
    const third = sendRequest(fixture.url(), "/explorer/mainnet/txs/5");
    const fourth = sendRequest(fixture.url(), "/explorer/mainnet/txs/6");
    await fixture.waitForArrivals(4);
    const secondRefusal = await sendRequest(fixture.url(), "/explorer/mainnet/txs/7");
    expect(secondRefusal.status).toBe(503);
    fixture.releaseAll();
    const [res3, res4] = await Promise.all([third, fourth]);
    expect(res3.status).toBe(200);
    expect(res4.status).toBe(200);
  });

  it("answers /healthz with 200 for both createServer call forms while full", async () => {
    for (const useServerOptions of [false, true]) {
      process.env.MAX_ACTIVE_EXPLORER_REQUESTS = "1";
      const fixture = createSlowServer({ useServerOptions });
      await listen(fixture.server);

      const blocked = sendRequest(fixture.url(), "/explorer/mainnet/txs/1");
      await fixture.waitForArrivals(1);

      const getHealth = await sendRequest(fixture.url(), "/healthz", "GET");
      expect(getHealth.status).toBe(200);
      expect(getHealth.headers["cache-control"]).toBe("no-store");
      expect(getHealth.body).toBe("ok");

      const headHealth = await sendRequest(fixture.url(), "/healthz", "HEAD");
      expect(headHealth.status).toBe(200);
      expect(headHealth.headers["cache-control"]).toBe("no-store");
      expect(headHealth.body).toBe("");

      fixture.releaseAll();
      expect((await blocked).status).toBe(200);
    }
  });

  it("frees a slot exactly once when a client disconnects", async () => {
    process.env.MAX_ACTIVE_EXPLORER_REQUESTS = "2";
    const fixture = createSlowServer();
    await listen(fixture.server);

    const req = http.request(`${fixture.url()}/explorer/mainnet/txs/drop`, {
      agent: false,
    });
    const reqError = new Promise<void>((resolve) => {
      req.on("error", () => resolve());
    });
    req.end();
    const kept = sendRequest(fixture.url(), "/explorer/mainnet/txs/kept");
    await fixture.waitForArrivals(2);

    req.destroy();
    await Promise.all([reqError, fixture.waitForCloses(1)]);

    // One slot should be free again, and taking it should fill the server again.
    const replacement = sendRequest(fixture.url(), "/explorer/mainnet/txs/new");
    await fixture.waitForArrivals(3);
    const over = await sendRequest(fixture.url(), "/explorer/mainnet/txs/over");
    expect(over.status).toBe(503);

    fixture.releaseAll();
    const [keptRes, replacementRes] = await Promise.all([kept, replacement]);
    expect(keptRes.status).toBe(200);
    expect(replacementRes.status).toBe(200);
    await fixture.waitForCloses(3);

    // Ensure the disconnected request did not decrement active below zero.
    const a = sendRequest(fixture.url(), "/explorer/mainnet/txs/a");
    const b = sendRequest(fixture.url(), "/explorer/mainnet/txs/b");
    await fixture.waitForArrivals(5);
    const c = await sendRequest(fixture.url(), "/explorer/mainnet/txs/c");
    expect(c.status).toBe(503);
    fixture.releaseAll();
    expect((await a).status).toBe(200);
    expect((await b).status).toBe(200);
  });

  it("passes / and static paths through uncounted while full", async () => {
    process.env.MAX_ACTIVE_EXPLORER_REQUESTS = "1";
    const fixture = createSlowServer();
    await listen(fixture.server);

    const blocked = sendRequest(fixture.url(), "/explorer/mainnet/txs/1");
    await fixture.waitForArrivals(1);

    const home = await sendRequest(fixture.url(), "/");
    expect(home.status).toBe(200);
    expect(home.body).toBe("ok:/");

    const chunk = await sendRequest(
      fixture.url(),
      "/_next/static/chunks/app.js",
    );
    expect(chunk.status).toBe(200);
    expect(chunk.body).toBe("ok:/_next/static/chunks/app.js");

    const icon = await sendRequest(fixture.url(), "/favicon.ico");
    expect(icon.status).toBe(200);
    expect(icon.body).toBe("ok:/favicon.ico");

    fixture.releaseAll();
    expect((await blocked).status).toBe(200);
  });

  it("falls back to 24 when MAX_ACTIVE_EXPLORER_REQUESTS is invalid", async () => {
    expect(guard.DEFAULT_MAX_ACTIVE).toBe(24);
    for (const invalid of ["", "   ", "0", "-5", "3.5", "abc", "12px", "1e2"]) {
      expect(guard.parseMaxActive(invalid)).toBe(24);
    }
    expect(guard.parseMaxActive("10")).toBe(10);
    expect(guard.parseMaxActive(" 42 ")).toBe(42);

    process.env.MAX_ACTIVE_EXPLORER_REQUESTS = "not-a-number";
    const fixture = createSlowServer();
    await listen(fixture.server);

    const inFlight = Array.from({ length: 24 }, (_, i) =>
      sendRequest(fixture.url(), `/explorer/mainnet/txs/${i}`),
    );
    await fixture.waitForArrivals(24);

    const refused = await sendRequest(fixture.url(), "/explorer/mainnet/txs/24");
    expect(refused.status).toBe(503);

    fixture.releaseAll();
    const responses = await Promise.all(inFlight);
    expect(responses.every((res) => res.status === 200)).toBe(true);
  });

  it("logs refused requests at most once per minute with no request identity", () => {
    vi.useFakeTimers();
    const logs: string[] = [];

    const makeMockRes = () => {
      const res = new EventEmitter() as EventEmitter & {
        statusCode?: number;
        headers?: Record<string, string | number>;
        ended: boolean;
        writeHead: (code: number, headers: Record<string, string | number>) => void;
        end: () => void;
      };
      res.ended = false;
      res.writeHead = (code, headers) => {
        res.statusCode = code;
        res.headers = headers;
      };
      res.end = () => {
        res.ended = true;
        res.emit("finish");
        res.emit("close");
      };
      return res;
    };

    const held: ReturnType<typeof makeMockRes>[] = [];
    const wrapped = guard.wrapListener(
      (_req, res) => {
        held.push(res as unknown as ReturnType<typeof makeMockRes>);
      },
      { maxActive: 1, log: (line) => logs.push(line) },
    );

    const req = { method: "GET", url: "/explorer/mainnet/txs/secret-hash" } as IncomingMessage;
    wrapped(req, makeMockRes() as unknown as ServerResponse);
    vi.advanceTimersByTime(guard.LOG_INTERVAL_MS);
    expect(logs).toHaveLength(0);

    wrapped(req, makeMockRes() as unknown as ServerResponse);
    wrapped(req, makeMockRes() as unknown as ServerResponse);
    vi.advanceTimersByTime(guard.LOG_INTERVAL_MS - 1);
    expect(logs).toHaveLength(0);

    vi.advanceTimersByTime(1);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("2");
    expect(logs[0]).toContain("1");
    expect(logs[0]).not.toContain("/explorer/");
    expect(logs[0]).not.toContain("secret-hash");

    // Next minute with no refusals logs nothing.
    vi.advanceTimersByTime(guard.LOG_INTERVAL_MS);
    expect(logs).toHaveLength(1);

    for (const res of held) res.end();
    wrapped.dispose();
  });

  it("never reads headers or socket on requests", () => {
    const wrapped = guard.wrapListener(
      (_req, res) => {
        res.writeHead(200);
        res.end();
      },
      { maxActive: 1, log: () => {} },
    );

    const makeReq = (method: string, url: string) => {
      const req = { method, url };
      Object.defineProperty(req, "headers", {
        get() {
          throw new Error("headers must not be read");
        },
      });
      Object.defineProperty(req, "socket", {
        get() {
          throw new Error("socket must not be read");
        },
      });
      return req as unknown as IncomingMessage;
    };

    const makeRes = () => {
      const res = new EventEmitter() as EventEmitter & {
        writeHead: () => void;
        end: () => void;
      };
      res.writeHead = () => {};
      res.end = () => {};
      return res as unknown as ServerResponse;
    };

    expect(() => wrapped(makeReq("GET", "/healthz"), makeRes())).not.toThrow();
    expect(() =>
      wrapped(makeReq("GET", "/explorer/mainnet/txs/1"), makeRes()),
    ).not.toThrow();
    expect(() =>
      wrapped(makeReq("GET", "/explorer/mainnet/txs/2"), makeRes()),
    ).not.toThrow();
    wrapped.dispose();
  });
});
