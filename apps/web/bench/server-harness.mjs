import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startStubUpstreams } from "./stub-upstreams.mjs";

const BENCH_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(BENCH_DIR, "..");
const STANDALONE_APP_DIR = path.join(WEB_DIR, ".next", "standalone", "apps", "web");
const STANDALONE_SERVER = path.join(STANDALONE_APP_DIR, "server.js");
const CPU_METER = path.join(BENCH_DIR, "cpu-meter.mjs");

function ensureLink(src, dest) {
  if (!fs.existsSync(src)) return;
  try {
    const stat = fs.lstatSync(dest);
    if (stat.isSymbolicLink() || stat.isDirectory() || stat.isFile()) return;
  } catch {
    // Missing destination; create symlink below.
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.symlinkSync(src, dest, "dir");
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    import("node:net").then(({ createServer }) => {
      const server = createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        server.close(() => {
          if (!addr || typeof addr === "string") {
            reject(new Error("Could not allocate port"));
            return;
          }
          resolve(addr.port);
        });
      });
    }, reject);
  });
}

async function waitForReady(baseUrl, readyPath, child, stderrLines, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Next.js server exited prematurely with code ${child.exitCode}\n${stderrLines.join("")}`,
      );
    }
    try {
      const res = await fetch(`${baseUrl}${readyPath}`);
      if (res.status === 200) {
        await res.text();
        return;
      }
      await res.text();
    } catch {
      // Server not listening yet.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(
    `Timed out waiting for Next.js server at ${baseUrl}${readyPath}\n${stderrLines.join("")}`,
  );
}

/**
 * Start stub upstreams and a single-process production Next.js server.
 * Caller must call `close()` in a `finally` block.
 */
export async function startBenchServer({
  lookupTx,
  readyPath = "/",
  cpuProfDir,
  extraEnv = {},
  ensureAssets = true,
}) {
  if (!fs.existsSync(STANDALONE_SERVER)) {
    throw new Error(
      `Standalone server not found at ${STANDALONE_SERVER}. Run "SKIP_VALIDATION=1 pnpm build" first.`,
    );
  }

  if (ensureAssets) {
    ensureLink(
      path.join(WEB_DIR, ".next", "static"),
      path.join(STANDALONE_APP_DIR, ".next", "static"),
    );
    ensureLink(
      path.join(WEB_DIR, "public"),
      path.join(STANDALONE_APP_DIR, "public"),
    );
  }

  const upstreams = await startStubUpstreams(lookupTx);
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  const nodeArgs = ["--import", CPU_METER];
  if (cpuProfDir) {
    fs.mkdirSync(cpuProfDir, { recursive: true });
    nodeArgs.push("--cpu-prof", `--cpu-prof-dir=${cpuProfDir}`);
  }
  nodeArgs.push(STANDALONE_SERVER);

  const stderrLines = [];
  const child = spawn(process.execPath, nodeArgs, {
    cwd: STANDALONE_APP_DIR,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: {
      ...process.env,
      TZ: "UTC",
      NODE_ENV: "production",
      SKIP_VALIDATION: "1",
      HOSTNAME: "127.0.0.1",
      PORT: String(port),
      MAINNET_BLOCKFROST_KEY: "bench-dummy-key",
      PREPROD_BLOCKFROST_KEY: "bench-dummy-key",
      PREVIEW_BLOCKFROST_KEY: "bench-dummy-key",
      NEXT_PUBLIC_CBOR_ENDPOINT: "http://127.0.0.1:1/api/cbor",
      MAINNET_DOLOS_BLOCKFROST_URL: upstreams.blockfrostUrl,
      MAINNET_DOLOS_UTXORPC_URL: upstreams.utxorpcUrl,
      MAINNET_DOLOS_BLOCKFROST_API_KEY: "bench-dummy-key",
      MAINNET_DOLOS_UTXORPC_API_KEY: "bench-dummy-key",
      UPSTREAM_REQUEST_LOG: "0",
      ...extraEnv,
    },
  });

  child.stdout?.resume();
  child.stderr?.on("data", (chunk) => {
    stderrLines.push(chunk.toString());
    if (stderrLines.length > 80) stderrLines.shift();
  });

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    if (child.exitCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (child.exitCode === null) child.kill("SIGKILL");
        }, 5_000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
        child.kill("SIGTERM");
      });
    }
    await upstreams.close();
  };

  try {
    await waitForReady(baseUrl, readyPath, child, stderrLines);
  } catch (err) {
    await close();
    throw err;
  }

  function getCpuUs() {
    return new Promise((resolve, reject) => {
      if (child.exitCode !== null) {
        reject(new Error("Server process already exited"));
        return;
      }
      const onMessage = (msg) => {
        if (msg && typeof msg === "object" && msg.type === "cpu" && msg.usage) {
          child.off("exit", onExit);
          resolve(msg.usage.user + msg.usage.system);
        } else {
          child.once("message", onMessage);
        }
      };
      const onExit = (code) => {
        child.off("message", onMessage);
        reject(new Error(`Server exited (${code}) while reading CPU usage`));
      };
      child.once("message", onMessage);
      child.once("exit", onExit);
      child.send({ type: "cpu" });
    });
  }

  return {
    baseUrl,
    pid: child.pid,
    getCpuUs,
    close,
  };
}
