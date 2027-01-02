export interface FixtureStats {
  inputs: number;
  outputs: number;
  refInputs: number;
  tokens: number;
  scripts: number;
  redeemers: number;
}

export interface TxFixture {
  name: string;
  hash: string;
  cborHex: string;
  cborBytes: number;
  indexInBlock: number;
  blockHash: string;
  blockHeight: bigint;
  blockSlot: bigint;
  stats: FixtureStats;
  readTxResponse: unknown;
}

export function getFixtureCount(): number;
export function getCanonicalFixtures(): TxFixture[];
export function createFixtureVariant(fixtureIndex: number, nonce: number): TxFixture;
