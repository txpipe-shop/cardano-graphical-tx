import { createRequire } from "node:module";
import { cborParse } from "@laceanatomy/napi-pallas";
import { Tag, encode } from "cbor2";

const require = createRequire(import.meta.url);
const sdkEntry = require.resolve("@laceanatomy/utxorpc-sdk");
const sdkRequire = createRequire(sdkEntry);
const { cardano } = sdkRequire("@utxorpc/spec");

// Fixed historical timestamp: 2025-01-01T00:00:00Z
const BASE_TIMESTAMP_MS = 1_735_689_600_000n;
const BASE_BLOCK_HEIGHT = 10_500_000n;
const BASE_BLOCK_SLOT = 135_000_000n;

function detBytes(len, seed) {
  const out = new Uint8Array(len);
  let state = (seed >>> 0) || 1;
  for (let i = 0; i < len; i += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    out[i] = (state >>> 24) & 0xff;
  }
  return out;
}

function makeBaseAddress(seed, isScript = false) {
  // 0x01: mainnet key payment + key stake; 0x11: mainnet script payment + key stake
  const bytes = new Uint8Array(57);
  bytes[0] = isScript ? 0x11 : 0x01;
  bytes.set(detBytes(28, seed), 1);
  bytes.set(detBytes(28, seed + 10_000), 29);
  return bytes;
}

function makeRewardAccount(seed) {
  // 0xe1: mainnet key reward account
  const bytes = new Uint8Array(29);
  bytes[0] = 0xe1;
  bytes.set(detBytes(28, seed), 1);
  return bytes;
}

function makePolicyId(idx) {
  return detBytes(28, 30_000 + idx * 97);
}

function makeAssetName(label) {
  return new Uint8Array(Buffer.from(label, "utf8"));
}

function makePlutusDatum(seed) {
  return encode(
    new Tag(121, [
      BigInt(1000 + seed),
      detBytes(32, 50_000 + seed),
      [BigInt(seed), BigInt(seed * 7 + 3)],
      new Map([[detBytes(4, 60_000 + seed), BigInt(42 + seed)]]),
    ]),
  );
}

function makePlutusScriptBytes(seed, size = 48) {
  // Simple valid CBOR byte string wrapped inside Plutus script witness entry
  return detBytes(size, 70_000 + seed);
}

function encodeValueCbor(coin, assets) {
  if (!assets || assets.length === 0) {
    return coin;
  }
  const byPolicy = new Map();
  for (const a of assets) {
    const pHex = Buffer.from(a.policyId).toString("hex");
    if (!byPolicy.has(pHex)) {
      byPolicy.set(pHex, { policyId: a.policyId, items: new Map() });
    }
    byPolicy.get(pHex).items.set(a.name, a.amount);
  }
  const maMap = new Map();
  for (const { policyId, items } of byPolicy.values()) {
    maMap.set(policyId, items);
  }
  return [coin, maMap];
}

function encodeOutputCbor(out) {
  const map = new Map();
  map.set(0, out.address);
  map.set(1, encodeValueCbor(out.coin, out.assets));
  if (out.inlineDatum) {
    map.set(2, [1, new Tag(24, out.inlineDatum)]);
  } else if (out.datumHash) {
    map.set(2, [0, out.datumHash]);
  }
  if (out.scriptRefV2) {
    // [2, plutusV2ScriptBytes] wrapped in Tag 24
    map.set(3, new Tag(24, encode([2, out.scriptRefV2])));
  }
  return map;
}

function toProtoBigInt(n) {
  return { bigInt: { case: "int", value: BigInt(n) } };
}

function toProtoMultiassets(assets, isMint = false) {
  if (!assets || assets.length === 0) return [];
  const byPolicy = new Map();
  for (const a of assets) {
    const pHex = Buffer.from(a.policyId).toString("hex");
    if (!byPolicy.has(pHex)) {
      byPolicy.set(pHex, { policyId: a.policyId, assets: [] });
    }
    byPolicy.get(pHex).assets.push({
      name: a.name,
      quantity: isMint
        ? { case: "mintCoin", value: toProtoBigInt(a.amount) }
        : { case: "outputCoin", value: toProtoBigInt(a.amount) },
    });
  }
  return [...byPolicy.values()];
}

function toProtoOutput(out) {
  return {
    address: out.address,
    coin: toProtoBigInt(out.coin),
    assets: toProtoMultiassets(out.assets, false),
    datum: out.inlineDatum
      ? {
          hash: out.datumHash ?? detBytes(32, 99_001),
          originalCbor: out.inlineDatum,
        }
      : undefined,
    script: out.scriptRefV2
      ? { script: { case: "plutusV2", value: out.scriptRefV2 } }
      : undefined,
  };
}

function toProtoMetadatum(value) {
  if (typeof value === "string") {
    return { metadatum: { case: "text", value } };
  }
  if (typeof value === "number" || typeof value === "bigint") {
    return { metadatum: { case: "int", value: BigInt(value) } };
  }
  if (value instanceof Uint8Array) {
    return { metadatum: { case: "bytes", value } };
  }
  if (Array.isArray(value)) {
    return {
      metadatum: {
        case: "array",
        value: { items: value.map(toProtoMetadatum) },
      },
    };
  }
  if (value instanceof Map) {
    return {
      metadatum: {
        case: "map",
        value: {
          pairs: [...value.entries()].map(([k, v]) => ({
            key: toProtoMetadatum(k),
            value: toProtoMetadatum(v),
          })),
        },
      },
    };
  }
  throw new Error(`Unsupported metadatum value: ${typeof value}`);
}

function makeAssetList(count, policyCount, seedBase, amountFn) {
  const list = [];
  for (let i = 0; i < count; i += 1) {
    const pIdx = i % policyCount;
    const policyId = makePolicyId(seedBase + pIdx);
    const name = makeAssetName(`TOK${pIdx}_${i}`);
    list.push({ policyId, name, amount: amountFn(i) });
  }
  return list;
}

function makeUtxos(count, opts) {
  const {
    seedBase,
    isScript = () => false,
    coinFn = (i) => 2_500_000n + BigInt(i) * 500_000n,
    assetsFn = () => [],
    inlineDatumFn = () => undefined,
    datumHashFn = () => undefined,
    scriptRefFn = () => undefined,
  } = opts;
  return Array.from({ length: count }, (_, i) => ({
    txHash: detBytes(32, seedBase + i * 17),
    index: i % 4,
    address: makeBaseAddress(seedBase + i * 31, isScript(i)),
    coin: coinFn(i),
    assets: assetsFn(i),
    inlineDatum: inlineDatumFn(i),
    datumHash: datumHashFn(i),
    scriptRefV2: scriptRefFn(i),
  }));
}

function buildSpecs() {
  const specs = [];

  // 1. simple-transfer: 1 in, 2 out, ADA only
  specs.push({
    name: "simple-transfer",
    fee: 170_000n,
    inputs: makeUtxos(1, { seedBase: 100 }),
    outputs: makeUtxos(2, { seedBase: 150 }),
  });

  // 2. transfer-with-metadata: 2 in, 3 out, validity interval, CIP-20 metadata
  specs.push({
    name: "transfer-with-metadata",
    fee: 185_000n,
    validityStart: 134_999_000n,
    ttl: 135_010_000n,
    inputs: makeUtxos(2, { seedBase: 200 }),
    outputs: makeUtxos(3, { seedBase: 250 }),
    metadata: new Map([
      [
        674n,
        new Map([["msg", ["Payment invoice #42", "Thank you for using Cardano"]]]),
      ],
    ]),
  });

  // 3. multi-output-payment: 4 in, 8 out, ADA only
  specs.push({
    name: "multi-output-payment",
    fee: 245_000n,
    inputs: makeUtxos(4, { seedBase: 300 }),
    outputs: makeUtxos(8, { seedBase: 350 }),
  });

  // 4. nft-mint-metadata: 2 in, 3 out, mint 3 NFTs, CIP-25 metadata
  const nftPolicy = makePolicyId(400);
  const nftAssets = [0, 1, 2].map((i) => ({
    policyId: nftPolicy,
    name: makeAssetName(`LaceNFT00${i}`),
    amount: 1n,
  }));
  const nftMetaInner = new Map();
  for (let i = 0; i < 3; i += 1) {
    nftMetaInner.set(
      `LaceNFT00${i}`,
      new Map([
        ["name", `Lace NFT #${i}`],
        ["image", `ipfs://QmBenchNftImage${i}`],
        ["mediaType", "image/png"],
      ]),
    );
  }
  specs.push({
    name: "nft-mint-metadata",
    fee: 290_000n,
    inputs: makeUtxos(2, { seedBase: 400 }),
    outputs: makeUtxos(3, {
      seedBase: 450,
      assetsFn: (i) => (i === 0 ? nftAssets : []),
    }),
    mint: nftAssets,
    metadata: new Map([
      [
        721n,
        new Map([[Buffer.from(nftPolicy).toString("hex"), nftMetaInner]]),
      ],
    ]),
  });

  // 5. inline-datums: 3 in (2 inline), 4 out (2 inline, 1 hash), 1 ref input
  specs.push({
    name: "inline-datums",
    fee: 310_000n,
    inputs: makeUtxos(3, {
      seedBase: 500,
      isScript: (i) => i < 2,
      inlineDatumFn: (i) => (i < 2 ? makePlutusDatum(500 + i) : undefined),
    }),
    outputs: makeUtxos(4, {
      seedBase: 550,
      isScript: (i) => i < 3,
      inlineDatumFn: (i) => (i < 2 ? makePlutusDatum(550 + i) : undefined),
      datumHashFn: (i) => (i === 2 ? detBytes(32, 55_002) : undefined),
    }),
    referenceInputs: makeUtxos(1, { seedBase: 580, isScript: () => true }),
  });

  // 6. plutus-v2-spend: script spend + ref script + collateral + scriptDataHash
  specs.push({
    name: "plutus-v2-spend",
    fee: 520_000n,
    inputs: makeUtxos(3, {
      seedBase: 600,
      isScript: (i) => i === 0,
      inlineDatumFn: (i) => (i === 0 ? makePlutusDatum(600) : undefined),
    }),
    outputs: makeUtxos(3, { seedBase: 650 }),
    referenceInputs: makeUtxos(1, {
      seedBase: 680,
      isScript: () => true,
      scriptRefFn: () => makePlutusScriptBytes(680, 96),
    }),
    collateralInputs: makeUtxos(1, { seedBase: 690 }),
    collateralReturn: makeUtxos(1, { seedBase: 695, coinFn: () => 4_200_000n })[0],
    totalCollateral: 800_000n,
    scriptDataHash: detBytes(32, 60_006),
    plutusV2Scripts: [makePlutusScriptBytes(606, 128)],
    plutusData: [new Tag(121, [1n, detBytes(16, 60_100)])],
    redeemers: [{ tag: 0, purpose: cardano.RedeemerPurpose.SPEND, index: 0, mem: 450_000n, steps: 180_000_000n }],
  });

  // 7. dex-swap-multi-script: 5 in (2 script), 5 out, 2 ref inputs, mint/burn, 3 redeemers
  const dexPolicy = makePolicyId(700);
  const swapTokens = makeAssetList(6, 2, 700, (i) => 1_000n + BigInt(i) * 50n);
  const dexMint = [
    { policyId: dexPolicy, name: makeAssetName("LP_TOKEN"), amount: 500n },
    { policyId: dexPolicy, name: makeAssetName("OLD_LP"), amount: -100n },
  ];
  specs.push({
    name: "dex-swap-multi-script",
    fee: 890_000n,
    inputs: makeUtxos(5, {
      seedBase: 700,
      isScript: (i) => i < 2,
      assetsFn: (i) => (i < 2 ? swapTokens.slice(i * 3, i * 3 + 3) : []),
      inlineDatumFn: (i) => (i < 2 ? makePlutusDatum(700 + i) : undefined),
    }),
    outputs: makeUtxos(5, {
      seedBase: 750,
      isScript: (i) => i < 2,
      assetsFn: (i) =>
        i === 0 ? swapTokens : i === 1 ? [dexMint[0]] : [],
      inlineDatumFn: (i) => (i < 2 ? makePlutusDatum(750 + i) : undefined),
    }),
    referenceInputs: makeUtxos(2, {
      seedBase: 780,
      isScript: () => true,
      scriptRefFn: (i) => makePlutusScriptBytes(780 + i, 128),
    }),
    mint: dexMint,
    collateralInputs: makeUtxos(1, { seedBase: 790 }),
    collateralReturn: makeUtxos(1, { seedBase: 795, coinFn: () => 3_600_000n })[0],
    totalCollateral: 1_400_000n,
    scriptDataHash: detBytes(32, 70_007),
    plutusV2Scripts: [makePlutusScriptBytes(707, 160), makePlutusScriptBytes(708, 96)],
    plutusData: [
      new Tag(121, [10n, detBytes(28, 70_100)]),
      new Tag(122, [20n, detBytes(28, 70_101)]),
    ],
    redeemers: [
      { tag: 0, purpose: cardano.RedeemerPurpose.SPEND, index: 0, mem: 620_000n, steps: 240_000_000n },
      { tag: 0, purpose: cardano.RedeemerPurpose.SPEND, index: 1, mem: 540_000n, steps: 210_000_000n },
      { tag: 1, purpose: cardano.RedeemerPurpose.MINT, index: 0, mem: 310_000n, steps: 120_000_000n },
    ],
  });

  // 8. token-heavy-small-utxos: 3 in (15 tokens each), 4 out (15 tokens each), 30 distinct across 4 policies
  const t8SetA = makeAssetList(15, 4, 800, (i) => BigInt(100 + i * 11));
  const t8SetB = makeAssetList(15, 4, 810, (i) => BigInt(200 + i * 13));
  specs.push({
    name: "token-heavy-small-utxos",
    fee: 410_000n,
    inputs: makeUtxos(3, {
      seedBase: 800,
      assetsFn: (i) => (i % 2 === 0 ? t8SetA : t8SetB),
    }),
    outputs: makeUtxos(4, {
      seedBase: 850,
      assetsFn: (i) => (i % 2 === 0 ? t8SetA : t8SetB),
    }),
  });

  // 9. token-heavy-many-policies: 5 in, 6 out, 50 distinct tokens across 10 policies, mint + burn
  const t9All = makeAssetList(50, 10, 900, (i) => BigInt(10 + i * 5));
  const t9Mint = [
    ...t9All.slice(0, 4).map((a) => ({ ...a, amount: 5n })),
    ...t9All.slice(4, 6).map((a) => ({ ...a, amount: -2n })),
  ];
  specs.push({
    name: "token-heavy-many-policies",
    fee: 620_000n,
    inputs: makeUtxos(5, {
      seedBase: 900,
      assetsFn: (i) => t9All.slice(i * 10, (i + 1) * 10),
    }),
    outputs: makeUtxos(6, {
      seedBase: 950,
      assetsFn: (i) =>
        i < 5 ? t9All.slice(i * 10, (i + 1) * 10) : t9Mint.slice(0, 4),
    }),
    mint: t9Mint,
  });

  // 10. large-utxo-fanout: 12 in, 18 out, 12 tokens, some inline datums
  const t10 = makeAssetList(12, 3, 1000, (i) => BigInt(50 + i * 7));
  specs.push({
    name: "large-utxo-fanout",
    fee: 780_000n,
    inputs: makeUtxos(12, {
      seedBase: 1000,
      assetsFn: (i) => (i < 4 ? t10.slice(i * 3, (i + 1) * 3) : []),
      inlineDatumFn: (i) => (i % 5 === 0 ? makePlutusDatum(1000 + i) : undefined),
    }),
    outputs: makeUtxos(18, {
      seedBase: 1050,
      assetsFn: (i) => (i < 6 ? t10.slice((i * 2) % 12, ((i * 2) % 12) + 2) : []),
      inlineDatumFn: (i) => (i % 6 === 0 ? makePlutusDatum(1050 + i) : undefined),
    }),
  });

  // 11. large-consolidation: 20 in (some with tokens & inline datums), 3 out, metadata
  const t11 = makeAssetList(10, 2, 1100, (i) => BigInt(1000 + i));
  specs.push({
    name: "large-consolidation",
    fee: 840_000n,
    inputs: makeUtxos(20, {
      seedBase: 1100,
      assetsFn: (i) => (i % 4 === 0 ? t11.slice(0, 2) : []),
      inlineDatumFn: (i) => (i % 5 === 0 ? makePlutusDatum(1100 + i) : undefined),
    }),
    outputs: makeUtxos(3, {
      seedBase: 1150,
      assetsFn: (i) => (i === 0 ? t11 : []),
    }),
    metadata: new Map([
      [674n, new Map([["msg", ["UTxO consolidation batch"]]])],
    ]),
  });

  // 12. heavy-all-features: 10 in, 12 out, 40 tokens, 3 ref scripts, 4 inline datums, 4 redeemers, withdrawals, signers, metadata, collateral
  const t12 = makeAssetList(40, 8, 1200, (i) => BigInt(25 + i * 3));
  const t12Mint = [
    { policyId: makePolicyId(1200), name: makeAssetName("HEAVY_MINT"), amount: 100n },
    { policyId: makePolicyId(1201), name: makeAssetName("HEAVY_BURN"), amount: -50n },
  ];
  specs.push({
    name: "heavy-all-features",
    fee: 1_250_000n,
    validityStart: 134_998_500n,
    ttl: 135_020_000n,
    inputs: makeUtxos(10, {
      seedBase: 1200,
      isScript: (i) => i < 3,
      assetsFn: (i) => t12.slice((i * 4) % 40, ((i * 4) % 40) + 4),
      inlineDatumFn: (i) => (i < 2 ? makePlutusDatum(1200 + i) : undefined),
    }),
    outputs: makeUtxos(12, {
      seedBase: 1250,
      isScript: (i) => i < 2,
      assetsFn: (i) =>
        i < 10 ? t12.slice((i * 4) % 40, ((i * 4) % 40) + 4) : t12Mint.slice(0, 1),
      inlineDatumFn: (i) => (i < 2 ? makePlutusDatum(1250 + i) : undefined),
      datumHashFn: (i) => (i === 2 ? detBytes(32, 12_002) : undefined),
    }),
    referenceInputs: makeUtxos(3, {
      seedBase: 1280,
      isScript: () => true,
      scriptRefFn: (i) => makePlutusScriptBytes(1280 + i, 128),
    }),
    mint: t12Mint,
    withdrawals: [{ rewardAccount: makeRewardAccount(1291), amount: 5_000_000n }],
    requiredSigners: [detBytes(28, 12_920), detBytes(28, 12_921)],
    networkId: 1,
    collateralInputs: makeUtxos(1, { seedBase: 1295 }),
    collateralReturn: makeUtxos(1, { seedBase: 1296, coinFn: () => 4_000_000n })[0],
    totalCollateral: 1_900_000n,
    scriptDataHash: detBytes(32, 12_012),
    plutusV2Scripts: [makePlutusScriptBytes(1212, 160), makePlutusScriptBytes(1213, 128)],
    plutusData: [
      new Tag(121, [100n, detBytes(32, 12_100)]),
      new Tag(122, [200n, detBytes(32, 12_101)]),
    ],
    redeemers: [
      { tag: 0, purpose: cardano.RedeemerPurpose.SPEND, index: 0, mem: 700_000n, steps: 260_000_000n },
      { tag: 0, purpose: cardano.RedeemerPurpose.SPEND, index: 1, mem: 650_000n, steps: 250_000_000n },
      { tag: 0, purpose: cardano.RedeemerPurpose.SPEND, index: 2, mem: 550_000n, steps: 220_000_000n },
      { tag: 1, purpose: cardano.RedeemerPurpose.MINT, index: 0, mem: 380_000n, steps: 140_000_000n },
    ],
    metadata: new Map([
      [674n, new Map([["msg", ["Heavy benchmark fixture"]]])],
      [
        721n,
        new Map([
          [
            Buffer.from(makePolicyId(1200)).toString("hex"),
            new Map([["HEAVY_MINT", new Map([["name", "Heavy Mint Asset"]])]]),
          ],
        ]),
      ],
    ]),
  });

  return specs;
}

const SPECS = buildSpecs();

function buildFixtureFromSpec(spec, fixtureIndex, nonce = 0) {
  const fee = spec.fee + BigInt(nonce);
  const body = new Map();
  body.set(
    0,
    spec.inputs.map((inp) => [inp.txHash, inp.index]),
  );
  body.set(1, spec.outputs.map(encodeOutputCbor));
  body.set(2, fee);
  if (spec.ttl !== undefined) {
    body.set(3, spec.ttl);
  }
  if (spec.withdrawals && spec.withdrawals.length > 0) {
    const wdMap = new Map();
    for (const w of spec.withdrawals) {
      wdMap.set(w.rewardAccount, w.amount);
    }
    body.set(5, wdMap);
  }
  if (spec.metadata) {
    body.set(7, detBytes(32, 80_000 + fixtureIndex * 10 + nonce));
  }
  if (spec.validityStart !== undefined) {
    body.set(8, spec.validityStart);
  }
  if (spec.mint && spec.mint.length > 0) {
    const mintByPolicy = new Map();
    for (const a of spec.mint) {
      const pHex = Buffer.from(a.policyId).toString("hex");
      if (!mintByPolicy.has(pHex)) {
        mintByPolicy.set(pHex, { policyId: a.policyId, items: new Map() });
      }
      mintByPolicy.get(pHex).items.set(a.name, a.amount);
    }
    const mintMap = new Map();
    for (const { policyId, items } of mintByPolicy.values()) {
      mintMap.set(policyId, items);
    }
    body.set(9, mintMap);
  }
  if (spec.scriptDataHash) {
    body.set(11, spec.scriptDataHash);
  }
  if (spec.collateralInputs && spec.collateralInputs.length > 0) {
    body.set(
      13,
      spec.collateralInputs.map((c) => [c.txHash, c.index]),
    );
  }
  if (spec.requiredSigners && spec.requiredSigners.length > 0) {
    body.set(14, spec.requiredSigners);
  }
  if (spec.networkId !== undefined) {
    body.set(15, spec.networkId);
  }
  if (spec.collateralReturn) {
    body.set(16, encodeOutputCbor(spec.collateralReturn));
  }
  if (spec.totalCollateral !== undefined) {
    body.set(17, spec.totalCollateral);
  }
  if (spec.referenceInputs && spec.referenceInputs.length > 0) {
    body.set(
      18,
      spec.referenceInputs.map((inp) => [inp.txHash, inp.index]),
    );
  }

  const witnessSet = new Map();
  witnessSet.set(0, [
    [detBytes(32, 90_000 + fixtureIndex), detBytes(64, 91_000 + fixtureIndex)],
  ]);
  if (spec.plutusData && spec.plutusData.length > 0) {
    witnessSet.set(4, spec.plutusData);
  }
  if (spec.redeemers && spec.redeemers.length > 0) {
    witnessSet.set(
      5,
      spec.redeemers.map((r) => [
        r.tag,
        r.index,
        new Tag(121, [BigInt(r.index)]),
        [r.mem, r.steps],
      ]),
    );
  }
  if (spec.plutusV2Scripts && spec.plutusV2Scripts.length > 0) {
    witnessSet.set(6, spec.plutusV2Scripts);
  }

  const auxData = spec.metadata ? spec.metadata : null;
  const cborBytes = encode([body, witnessSet, true, auxData]);
  const cborHex = Buffer.from(cborBytes).toString("hex");

  const parsed = cborParse(cborHex);
  if (parsed.error || !parsed.cborRes) {
    throw new Error(
      `Fixture ${spec.name} (nonce=${nonce}) failed cborParse: ${parsed.error}`,
    );
  }

  const txHashHex = parsed.cborRes.txHash.toLowerCase();
  const txHashBytes = Buffer.from(txHashHex, "hex");
  const blockHeight = BASE_BLOCK_HEIGHT + BigInt(fixtureIndex * 10);
  const blockSlot = BASE_BLOCK_SLOT + BigInt(fixtureIndex * 200);
  const blockHashBytes = detBytes(32, 40_000 + fixtureIndex);
  const blockHashHex = Buffer.from(blockHashBytes).toString("hex");
  const blockTimestampMs = BASE_TIMESTAMP_MS + BigInt(fixtureIndex * 60_000);
  const indexInBlock = fixtureIndex % 15;

  const spendRedeemersByIndex = new Map();
  const mintRedeemers = [];
  for (const r of spec.redeemers ?? []) {
    const msg = {
      purpose: r.purpose,
      index: r.index,
      exUnits: { memory: r.mem, steps: r.steps },
    };
    if (r.purpose === cardano.RedeemerPurpose.SPEND) {
      spendRedeemersByIndex.set(r.index, msg);
    } else if (r.purpose === cardano.RedeemerPurpose.MINT) {
      mintRedeemers.push(msg);
    }
  }

  const mintMultiassets = toProtoMultiassets(spec.mint, true);
  if (mintMultiassets.length > 0 && mintRedeemers.length > 0) {
    mintMultiassets[0].redeemer = mintRedeemers[0];
  }

  const u5cTx = {
    hash: txHashBytes,
    fee: toProtoBigInt(fee),
    successful: true,
    inputs: spec.inputs.map((inp, idx) => ({
      txHash: inp.txHash,
      outputIndex: inp.index,
      asOutput: toProtoOutput(inp),
      redeemer: spendRedeemersByIndex.get(idx),
    })),
    outputs: spec.outputs.map(toProtoOutput),
    referenceInputs: (spec.referenceInputs ?? []).map((inp) => ({
      txHash: inp.txHash,
      outputIndex: inp.index,
      asOutput: toProtoOutput(inp),
    })),
    mint: mintMultiassets,
    witnesses: {
      script: (spec.plutusV2Scripts ?? []).map((bytes) => ({
        script: { case: "plutusV2", value: bytes },
      })),
    },
    auxiliary: spec.metadata
      ? {
          metadata: [...spec.metadata.entries()].map(([label, value]) => ({
            label: BigInt(label),
            value: toProtoMetadatum(value),
          })),
        }
      : undefined,
    validity:
      spec.validityStart !== undefined || spec.ttl !== undefined
        ? {
            start: spec.validityStart ?? 0n,
            ttl: spec.ttl ?? 0n,
          }
        : undefined,
    withdrawals: (spec.withdrawals ?? []).map((w) => ({
      rewardAccount: w.rewardAccount,
      coin: toProtoBigInt(w.amount),
    })),
    collateral:
      spec.collateralInputs && spec.collateralInputs.length > 0
        ? {
            collateral: spec.collateralInputs.map((c) => ({
              txHash: c.txHash,
              outputIndex: c.index,
              asOutput: toProtoOutput(c),
            })),
            collateralReturn: spec.collateralReturn
              ? toProtoOutput(spec.collateralReturn)
              : undefined,
            totalCollateral:
              spec.totalCollateral !== undefined
                ? toProtoBigInt(spec.totalCollateral)
                : undefined,
          }
        : undefined,
  };

  const uniqueTokens = new Set();
  for (const utxo of [...spec.inputs, ...spec.outputs]) {
    for (const a of utxo.assets ?? []) {
      uniqueTokens.add(
        `${Buffer.from(a.policyId).toString("hex")}${Buffer.from(a.name).toString("hex")}`,
      );
    }
  }
  for (const a of spec.mint ?? []) {
    uniqueTokens.add(
      `${Buffer.from(a.policyId).toString("hex")}${Buffer.from(a.name).toString("hex")}`,
    );
  }

  return {
    name: spec.name,
    hash: txHashHex,
    cborHex,
    cborBytes: cborBytes.length,
    indexInBlock,
    blockHash: blockHashHex,
    blockHeight,
    blockSlot,
    stats: {
      inputs: spec.inputs.length,
      outputs: spec.outputs.length,
      refInputs: (spec.referenceInputs ?? []).length,
      tokens: uniqueTokens.size,
      scripts: (spec.plutusV2Scripts ?? []).length,
      redeemers: (spec.redeemers ?? []).length,
    },
    readTxResponse: {
      tx: {
        nativeBytes: cborBytes,
        chain: { case: "cardano", value: u5cTx },
        blockRef: {
          slot: blockSlot,
          hash: blockHashBytes,
          height: blockHeight,
          timestamp: blockTimestampMs,
        },
      },
      ledgerTip: {
        slot: 140_000_000n,
        hash: Buffer.from("a".repeat(64), "hex"),
        height: 11_000_000n,
        timestamp: BASE_TIMESTAMP_MS,
      },
    },
  };
}

let canonicalCache;

export function getFixtureCount() {
  return SPECS.length;
}

export function getCanonicalFixtures() {
  if (!canonicalCache) {
    canonicalCache = SPECS.map((spec, idx) => buildFixtureFromSpec(spec, idx, 0));
  }
  return canonicalCache;
}

/** Generate a deterministic variant with a unique real txHash for cache-miss benchmarking. */
export function createFixtureVariant(fixtureIndex, nonce) {
  const spec = SPECS[fixtureIndex];
  if (!spec) {
    throw new Error(`Invalid fixture index: ${fixtureIndex}`);
  }
  return buildFixtureFromSpec(spec, fixtureIndex, nonce);
}
