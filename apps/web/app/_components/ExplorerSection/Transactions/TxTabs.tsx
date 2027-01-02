"use client";

import { Button } from "@heroui/react";
import { type cardano } from "@laceanatomy/types";
import { type Network } from "@laceanatomy/types/cardano";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useGraphical } from "~/app/_contexts";
import { type ITransaction } from "~/app/_interfaces";
import { ROUTES, type TxTab } from "~/app/_utils";
import { buildTabUrl } from "~/app/_utils/tabs";
import { DetailTabs } from "../../DetailTabs";
import { DissectSection } from "../../DissectSection/DissectSection";
import { Playground } from "../../GraphicalSection";
import {
  parseTxToGraphical,
  setITransaction,
} from "../../Input/TxInput/txInput.helper";
import Loading from "../../Loading";
import TxCbor from "./TxCbor";
import TxDatum from "./TxDatum";
import TxOverview from "./TxOverview";
import TxScripts from "./TxScripts";

interface TxTabsProps {
  txHash?: string;
  tx?: ITransaction;
  cardanoTx?: cardano.Tx;
  cbor?: string;
  chain: Network;
  tab: TxTab;
}

export default function TxTabs({
  txHash,
  tx: txProp,
  cardanoTx: cardanoTxProp,
  cbor: cborProp,
  tab: initialTab,
  chain,
}: TxTabsProps) {
  const [active, setActive] = useState<TxTab>(initialTab);
  const { setTransactionBox, dimensions } = useGraphical();
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();

  const resolvedHash = txHash ?? txProp?.txHash ?? cardanoTxProp?.hash ?? "";

  const [cache, setCache] = useState<{
    hash: string;
    tx?: ITransaction;
    cardanoTx?: cardano.Tx;
    cbor?: string;
  }>(() => ({
    hash: resolvedHash,
    tx: txProp,
    cardanoTx: cardanoTxProp,
    cbor: cborProp,
  }));

  if (
    cache.hash !== resolvedHash ||
    (txProp !== undefined && cache.tx !== txProp) ||
    (cardanoTxProp !== undefined && cache.cardanoTx !== cardanoTxProp) ||
    (cborProp !== undefined && cache.cbor !== cborProp)
  ) {
    const base = cache.hash === resolvedHash ? cache : { hash: resolvedHash };
    setCache({
      hash: resolvedHash,
      tx: txProp ?? base.tx,
      cardanoTx: cardanoTxProp ?? base.cardanoTx,
      cbor: cborProp ?? base.cbor,
    });
  }

  const effectiveTx =
    txProp ?? (cache.hash === resolvedHash ? cache.tx : undefined);
  const effectiveCardanoTx =
    cardanoTxProp ??
    (cache.hash === resolvedHash ? cache.cardanoTx : undefined);
  const effectiveCbor =
    cborProp ?? (cache.hash === resolvedHash ? cache.cbor : undefined);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setActive(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (active !== "Diagram" || !effectiveTx) return;
    if (dimensions.width === 0 || dimensions.height === 0) return;

    setITransaction(
      [effectiveTx],
      { transactions: [], utxos: {} },
      setTransactionBox,
      () => {},
      () => {},
      { x: dimensions.width, y: dimensions.height },
    );
  }, [active, setTransactionBox, dimensions.width, dimensions.height, effectiveTx]);

  const dissectTx = useMemo(() => {
    if (active !== "Dissect" || !effectiveTx) return undefined;
    return parseTxToGraphical([effectiveTx], { transactions: [], utxos: {} })[0];
  }, [active, effectiveTx]);

  const tabs = [
    {
      key: "Overview",
      title: "Overview",
      content:
        active === "Overview" ? (
          effectiveCardanoTx ? (
            <TxOverview tx={effectiveCardanoTx} chain={chain} />
          ) : (
            <Loading />
          )
        ) : null,
    },
    {
      key: "Diagram",
      title: "Diagram",
      content:
        active === "Diagram" ? (
          effectiveTx ? (
            <div className="relative h-[40vh] w-full overflow-hidden rounded-lg md:h-[60vh]">
              <Button
                as={Link}
                size="sm"
                variant="flat"
                className="absolute right-4 top-4 z-10 font-mono text-p-primary shadow-md bg-surface"
                href={`${ROUTES.GRAPHER}?hash=${effectiveTx.txHash}&net=${chain}`}
                target="_blank"
              >
                Playground
              </Button>
              <div className="h-full w-full">
                <Playground fillMode="parent" />
              </div>
            </div>
          ) : (
            <Loading />
          )
        ) : null,
    },
    {
      key: "Dissect",
      title: "Dissect",
      content:
        active === "Dissect" ? (
          dissectTx ? (
            <div className="overflow-visible">
              <DissectSection tx={dissectTx} chain={chain} />
            </div>
          ) : (
            <Loading />
          )
        ) : null,
    },
    {
      key: "CBOR",
      title: "CBOR",
      content:
        active === "CBOR" ? (
          effectiveCbor !== undefined ? (
            <div className="flex-1 min-h-0">
              <TxCbor cbor={effectiveCbor} />
            </div>
          ) : (
            <Loading />
          )
        ) : null,
    },
    {
      key: "Datum",
      title: "Datum",
      content:
        active === "Datum" ? (
          effectiveCardanoTx ? (
            <div className="flex-1 min-h-0 overflow-auto">
              <TxDatum tx={effectiveCardanoTx} />
            </div>
          ) : (
            <Loading />
          )
        ) : null,
    },
    {
      key: "Scripts",
      title: "Scripts",
      content:
        active === "Scripts" ? (
          effectiveCardanoTx ? (
            <div className="flex-1 min-h-0 overflow-auto">
              <TxScripts tx={effectiveCardanoTx} />
            </div>
          ) : (
            <Loading />
          )
        ) : null,
    },
  ];

  return (
    <DetailTabs
      tabs={tabs}
      defaultTab="Overview"
      activeTab={active}
      onTabChange={(key) => {
        const k = key as TxTab;
        setActive(k);

        const url = buildTabUrl(pathname ?? "", searchParams, k, "Overview");
        router.push(url);
      }}
      ariaLabel="Transaction details"
    />
  );
}
