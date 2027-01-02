import { cborParse } from "@laceanatomy/napi-pallas";
import { Hash } from "@laceanatomy/types";
import { type Network } from "@laceanatomy/types/cardano";
import { cache } from "react";
import { isEmpty } from "~/app/_utils";
import { getDolosProvider } from "~/server/api/dolos-provider";
import { loadTxPageData } from "./_shared";

async function parseCbor(cbor: string) {
  const res = cborParse(cbor);
  if (!isEmpty(res.error) || !res.cborRes) {
    throw new Error(res.error || "Transaction cbor could not be parsed");
  }
  return res.cborRes;
}

export const getTx = cache((chain: Network, hash: string) =>
  getDolosProvider(chain).getTx({ hash: Hash(hash) }),
);

export const getCbor = cache((chain: Network, hash: string) =>
  getDolosProvider(chain).getCBOR({ hash: Hash(hash) }),
);

export const loadGraphicalTx = cache(async (chain: Network, hash: string) => {
  const { tx } = await loadTxPageData(
    {
      getTx: () => getTx(chain, hash),
      getCBOR: () => getCbor(chain, hash),
    },
    Hash(hash),
    parseCbor,
  );
  return tx;
});
