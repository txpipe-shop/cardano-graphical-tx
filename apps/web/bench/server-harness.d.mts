import type { TxFixture } from "./fixtures.mjs";

export interface StartBenchServerOptions {
  lookupTx: (hash: string) => TxFixture | undefined;
  readyPath?: string;
  cpuProfDir?: string;
  extraEnv?: Record<string, string>;
  ensureAssets?: boolean;
}

export interface BenchServerHandle {
  baseUrl: string;
  pid: number | undefined;
  getCpuUs: () => Promise<number>;
  close: () => Promise<void>;
}

export function startBenchServer(
  options: StartBenchServerOptions,
): Promise<BenchServerHandle>;
