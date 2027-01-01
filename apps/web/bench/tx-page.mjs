import path from "node:path";
import { createFixtureVariant, getFixtureCount } from "./fixtures.mjs";
import { startBenchServer } from "./server-harness.mjs";

function parseArgs(argv) {
  const opts = {
    rounds: 10,
    warmup: 3,
    cpuProfDir: undefined,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--rounds" && argv[i + 1]) {
      opts.rounds = Number.parseInt(argv[++i], 10);
    } else if (arg === "--warmup" && argv[i + 1]) {
      opts.warmup = Number.parseInt(argv[++i], 10);
    } else if (arg === "--cpu-prof" && argv[i + 1]) {
      opts.cpuProfDir = path.resolve(argv[++i]);
    } else if (arg === "--json") {
      opts.json = true;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  if (!Number.isInteger(opts.rounds) || opts.rounds < 1) {
    throw new Error("--rounds must be a positive integer");
  }
  if (!Number.isInteger(opts.warmup) || opts.warmup < 0) {
    throw new Error("--warmup must be a non-negative integer");
  }
  return opts;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values) {
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

async function fetchTxPage(baseUrl, fixture) {
  const url = `${baseUrl}/explorer/mainnet/txs/${fixture.hash}`;
  const res = await fetch(url);
  const body = await res.text();
  if (res.status !== 200) {
    throw new Error(`Expected 200 for ${fixture.name} (${fixture.hash}), got ${res.status}`);
  }
  if (!body.includes(fixture.hash)) {
    throw new Error(`Response HTML for ${fixture.name} missing tx hash ${fixture.hash}`);
  }
  return Buffer.byteLength(body, "utf8");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const fixtureCount = getFixtureCount();
  const txMap = new Map();

  // Pre-build unique warmup and measurement variants so every request misses the cache.
  const warmupSets = [];
  for (let w = 0; w < opts.warmup; w += 1) {
    const round = [];
    for (let i = 0; i < fixtureCount; i += 1) {
      const f = createFixtureVariant(i, 1000 + w * 100);
      txMap.set(f.hash, f);
      round.push(f);
    }
    warmupSets.push(round);
  }

  const benchSets = [];
  for (let r = 0; r < opts.rounds; r += 1) {
    const round = [];
    for (let i = 0; i < fixtureCount; i += 1) {
      const f = createFixtureVariant(i, 2000 + r * 100);
      txMap.set(f.hash, f);
      round.push(f);
    }
    benchSets.push(round);
  }

  const readyFixture = createFixtureVariant(0, 999);
  txMap.set(readyFixture.hash, readyFixture);

  const server = await startBenchServer({
    lookupTx: (hash) => txMap.get(hash),
    readyPath: `/explorer/mainnet/txs/${readyFixture.hash}`,
    cpuProfDir: opts.cpuProfDir,
  });

  try {
    for (const round of warmupSets) {
      for (const fixture of round) {
        await fetchTxPage(server.baseUrl, fixture);
      }
    }

    const perFixture = Array.from({ length: fixtureCount }, (_, i) => ({
      name: benchSets[0][i].name,
      stats: benchSets[0][i].stats,
      cpuMs: [],
      htmlBytes: [],
    }));
    const allCpuMs = [];
    const allHtmlBytes = [];

    const totalStartCpuUs = await server.getCpuUs();
    for (const round of benchSets) {
      for (let i = 0; i < round.length; i += 1) {
        const fixture = round[i];
        const beforeUs = await server.getCpuUs();
        const bytes = await fetchTxPage(server.baseUrl, fixture);
        const afterUs = await server.getCpuUs();
        const cpuMs = (afterUs - beforeUs) / 1000;
        perFixture[i].cpuMs.push(cpuMs);
        perFixture[i].htmlBytes.push(bytes);
        allCpuMs.push(cpuMs);
        allHtmlBytes.push(bytes);
      }
    }
    const totalEndCpuUs = await server.getCpuUs();
    const totalCpuMs = (totalEndCpuUs - totalStartCpuUs) / 1000;
    const meanCpuMs = mean(allCpuMs);
    const medianCpuMs = median(allCpuMs);
    const meanHtmlKb = mean(allHtmlBytes) / 1024;

    const summary = {
      rounds: opts.rounds,
      warmup: opts.warmup,
      fixtures: fixtureCount,
      requests: allCpuMs.length,
      totalCpuMs,
      meanCpuMs,
      medianCpuMs,
      meanHtmlKb,
      perFixture: perFixture.map((entry) => ({
        name: entry.name,
        stats: entry.stats,
        meanCpuMs: mean(entry.cpuMs),
        medianCpuMs: median(entry.cpuMs),
        meanHtmlKb: mean(entry.htmlBytes) / 1024,
      })),
    };

    if (opts.json) {
      console.log(JSON.stringify(summary, null, 2));
      return;
    }

    console.log(
      `tx-page benchmark: ${summary.requests} requests (${opts.rounds} rounds x ${fixtureCount} fixtures, warmup=${opts.warmup})`,
    );
    console.log(
      "Fixture                    In/Out/Ref/Tok/Scr/Rdm   HTML (KB)   Mean CPU (ms)   Median CPU (ms)",
    );
    console.log(
      "-------------------------  ----------------------   ---------   -------------   ---------------",
    );
    for (const row of summary.perFixture) {
      const s = row.stats;
      const shape = `${s.inputs}/${s.outputs}/${s.refInputs}/${s.tokens}/${s.scripts}/${s.redeemers}`;
      console.log(
        `${row.name.padEnd(25)}  ${shape.padEnd(22)}   ${row.meanHtmlKb.toFixed(1).padStart(9)}   ${row.meanCpuMs.toFixed(2).padStart(13)}   ${row.medianCpuMs.toFixed(2).padStart(15)}`,
      );
    }
    console.log("");
    console.log(`Total CPU (server IPC): ${totalCpuMs.toFixed(1)} ms`);
    console.log(`Mean CPU per page:      ${meanCpuMs.toFixed(2)} ms`);
    console.log(`Median CPU per page:    ${medianCpuMs.toFixed(2)} ms`);
    console.log(`Mean HTML size:         ${meanHtmlKb.toFixed(1)} KB`);
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
