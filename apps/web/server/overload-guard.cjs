"use strict";

const http = require("node:http");
const moduleApi = require("node:module");

const DEFAULT_MAX_ACTIVE = 24;
const LOG_INTERVAL_MS = 60_000;
const RETRY_AFTER_SECONDS = "30";
const HEALTHZ_BODY = Buffer.from("ok", "utf8");
const BUSY_BODY = Buffer.from(
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Service Busy</title></head><body><h1>Service is busy</h1><p>Too many requests right now. Please try again in a moment.</p></body></html>\n',
  "utf8",
);

const PATCHED = Symbol.for("laceanatomy.overloadGuard.patched");
const WRAPPED = Symbol.for("laceanatomy.overloadGuard.wrapped");

function parseMaxActive(raw) {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : DEFAULT_MAX_ACTIVE;
  }
  if (typeof raw !== "string") return DEFAULT_MAX_ACTIVE;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return DEFAULT_MAX_ACTIVE;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_ACTIVE;
}

function getPathname(url) {
  if (typeof url !== "string" || url.length === 0) return "";
  const queryIndex = url.indexOf("?");
  const hashIndex = url.indexOf("#");
  let end = url.length;
  if (queryIndex !== -1 && queryIndex < end) end = queryIndex;
  if (hashIndex !== -1 && hashIndex < end) end = hashIndex;
  const rawPath = url.slice(0, end);
  if (rawPath.startsWith("/")) return rawPath;
  try {
    return new URL(url).pathname;
  } catch {
    return rawPath;
  }
}

function wrapListener(listener, options = {}) {
  if (typeof listener !== "function" || listener[WRAPPED]) return listener;

  const maxActive =
    options.maxActive !== undefined
      ? parseMaxActive(options.maxActive)
      : parseMaxActive(process.env.MAX_ACTIVE_EXPLORER_REQUESTS);
  const logIntervalMs =
    typeof options.logIntervalMs === "number" && options.logIntervalMs > 0
      ? options.logIntervalMs
      : LOG_INTERVAL_MS;
  const log =
    typeof options.log === "function"
      ? options.log
      : (line) => console.warn(line);

  let active = 0;
  let refused = 0;
  let peakActive = 0;
  let logTimer = null;

  function flushLog() {
    logTimer = null;
    if (refused === 0) return;
    const count = refused;
    const highest = peakActive;
    refused = 0;
    peakActive = active;
    log(
      `overload guard: refused ${count} explorer ${count === 1 ? "request" : "requests"} (highest active: ${highest})`,
    );
  }

  function recordRefusal() {
    refused += 1;
    if (active > peakActive) peakActive = active;
    if (logTimer === null) {
      logTimer = setTimeout(flushLog, logIntervalMs);
      if (typeof logTimer.unref === "function") logTimer.unref();
    }
  }

  function wrapped(req, res) {
    const method = req.method;
    const pathname = getPathname(req.url);

    if ((method === "GET" || method === "HEAD") && pathname === "/healthz") {
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Length": HEALTHZ_BODY.length,
      });
      if (method === "HEAD") res.end();
      else res.end(HEALTHZ_BODY);
      return;
    }

    if (!pathname.startsWith("/explorer/")) {
      return listener.call(this, req, res);
    }

    if (active >= maxActive) {
      recordRefusal();
      res.writeHead(503, {
        "Content-Type": "text/html; charset=utf-8",
        "Retry-After": RETRY_AFTER_SECONDS,
        "Cache-Control": "no-store",
        "Content-Length": BUSY_BODY.length,
      });
      if (method === "HEAD") res.end();
      else res.end(BUSY_BODY);
      return;
    }

    active += 1;
    if (active > peakActive) peakActive = active;

    let released = false;
    function release() {
      if (released) return;
      released = true;
      active -= 1;
    }

    // Listen on res rather than req: req emits close once a GET body finishes.
    res.once("close", release);
    res.once("finish", release);

    try {
      return listener.call(this, req, res);
    } catch (err) {
      release();
      throw err;
    }
  }

  wrapped[WRAPPED] = true;
  wrapped.dispose = () => {
    if (logTimer !== null) {
      clearTimeout(logTimer);
      logTimer = null;
    }
  };

  return wrapped;
}

function install(httpModule = http) {
  if (httpModule.createServer && httpModule.createServer[PATCHED]) {
    return httpModule.createServer;
  }

  const originalCreateServer = httpModule.createServer;

  function patchedCreateServer(options, listener) {
    let wrapped;
    let server;

    if (typeof options === "function") {
      wrapped = wrapListener(options);
      server = originalCreateServer.call(this, wrapped);
    } else if (typeof listener === "function") {
      wrapped = wrapListener(listener);
      server = originalCreateServer.call(this, options, wrapped);
    } else {
      return originalCreateServer.apply(this, arguments);
    }

    if (wrapped && typeof wrapped.dispose === "function") {
      server.once("close", wrapped.dispose);
    }
    return server;
  }

  patchedCreateServer[PATCHED] = true;
  httpModule.createServer = patchedCreateServer;

  if (httpModule === http && typeof moduleApi.syncBuiltinESMExports === "function") {
    moduleApi.syncBuiltinESMExports();
  }

  return patchedCreateServer;
}

install();

module.exports = {
  DEFAULT_MAX_ACTIVE,
  LOG_INTERVAL_MS,
  install,
  parseMaxActive,
  wrapListener,
};
