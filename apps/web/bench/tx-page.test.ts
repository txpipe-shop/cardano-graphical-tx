import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getCanonicalFixtures } from "./fixtures.mjs";
import { extractPageContent } from "./html-extract.mjs";
import { startBenchServer } from "./server-harness.mjs";

interface ExtractedPage {
  title: string;
  description: string;
  visibleText: string;
  links: string[];
}

interface BaselineFile {
  tabs: string[];
  pages: Record<string, Record<string, ExtractedPage>>;
}

const baselinePath = path.join(import.meta.dirname, "tx-page-baseline.json");
const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8")) as BaselineFile;
const fixtures = getCanonicalFixtures();

describe("transaction page HTML matches baseline", () => {
  let server: Awaited<ReturnType<typeof startBenchServer>>;

  beforeAll(async () => {
    const txMap = new Map(fixtures.map((f) => [f.hash, f]));
    server = await startBenchServer({
      lookupTx: (hash: string) => txMap.get(hash),
      readyPath: `/explorer/mainnet/txs/${fixtures[0]!.hash}`,
    });
  }, 60_000);

  afterAll(async () => {
    await server?.close();
  }, 30_000);

  for (const fixture of fixtures) {
    for (const tabKey of baseline.tabs) {
      const query = tabKey === "(default)" ? "" : `?tab=${tabKey}`;
      it(`${fixture.name} ${tabKey}`, async () => {
        const expected = baseline.pages[fixture.name]?.[tabKey];
        expect(expected).toBeDefined();

        const res = await fetch(
          `${server.baseUrl}/explorer/mainnet/txs/${fixture.hash}${query}`,
        );
        expect(res.status).toBe(200);
        const html = await res.text();
        const actual = extractPageContent(html);

        expect(actual.title).toBe(expected!.title);
        expect(actual.description).toBe(expected!.description);
        expect(actual.links).toEqual(expected!.links);
        expect(actual.visibleText).toBe(expected!.visibleText);
      }, 30_000);
    }
  }
});
