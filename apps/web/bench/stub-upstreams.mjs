import http from "node:http";
import http2 from "node:http2";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const sdkEntry = require.resolve("@laceanatomy/utxorpc-sdk");
const sdkRequire = createRequire(sdkEntry);
const { connectNodeAdapter } = sdkRequire("@connectrpc/connect-node");
const { query, queryConnect } = sdkRequire("@utxorpc/spec");
const { ConnectError, Code } = sdkRequire("@connectrpc/connect");

const TIP_HASH = "a".repeat(64);
const TIP_HEIGHT = 11_000_000;
const TIP_SLOT = 140_000_000;
const TIP_TIME = 1_735_689_600;

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Unexpected server address"));
        return;
      }
      resolve(addr.port);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

/**
 * Start local stub Blockfrost HTTP and UTxORPC HTTP/2 gRPC servers.
 * `lookupTx(hashHex)` returns a fixture entry or undefined.
 */
export async function startStubUpstreams(lookupTx) {
  const blockfrostServer = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("content-type", "application/json");

    if (url.pathname === "/blocks/latest") {
      res.writeHead(200);
      res.end(
        JSON.stringify({
          hash: TIP_HASH,
          height: TIP_HEIGHT,
          slot: TIP_SLOT,
          time: TIP_TIME,
        }),
      );
      return;
    }

    const txMatch = url.pathname.match(/^\/txs\/([0-9a-fA-F]{64})$/);
    if (txMatch) {
      const hash = txMatch[1].toLowerCase();
      const fixture = lookupTx(hash);
      if (!fixture) {
        res.writeHead(404);
        res.end(JSON.stringify({ status_code: 404, error: "Not Found", message: "The requested component has not been found." }));
        return;
      }
      res.writeHead(200);
      res.end(
        JSON.stringify({
          hash: fixture.hash,
          index: fixture.indexInBlock,
          block: fixture.blockHash,
          block_height: Number(fixture.blockHeight),
          slot: Number(fixture.blockSlot),
        }),
      );
      return;
    }

    res.writeHead(404);
    res.end(JSON.stringify({ status_code: 404, error: "Not Found", message: "Not Found" }));
  });

  const adapter = connectNodeAdapter({
    routes(router) {
      router.service(queryConnect.QueryService, {
        async readTx(req) {
          const hash = Buffer.from(req.hash).toString("hex").toLowerCase();
          const fixture = lookupTx(hash);
          if (!fixture) {
            throw new ConnectError(`Transaction ${hash} not found`, Code.NotFound);
          }
          return new query.ReadTxResponse(fixture.readTxResponse);
        },
      });
    },
  });

  const utxorpcServer = http2.createServer(adapter);
  const sessions = new Set();
  utxorpcServer.on("session", (session) => {
    sessions.add(session);
    session.on("close", () => sessions.delete(session));
  });

  const [blockfrostPort, utxorpcPort] = await Promise.all([
    listen(blockfrostServer),
    listen(utxorpcServer),
  ]);

  return {
    blockfrostUrl: `http://127.0.0.1:${blockfrostPort}`,
    utxorpcUrl: `http://127.0.0.1:${utxorpcPort}`,
    async close() {
      for (const session of sessions) {
        session.destroy();
      }
      await Promise.all([
        closeServer(blockfrostServer),
        closeServer(utxorpcServer),
      ]);
    },
  };
}
