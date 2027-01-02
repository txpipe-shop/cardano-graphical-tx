"use client";

import {
  type Address,
  cardano,
  HexString,
  hexToBech32,
  isBech32,
} from "@laceanatomy/types";
import { type Network } from "@laceanatomy/types/cardano";
import { ROUTES } from "~/app/_utils";
import CopyButton from "./CopyButton";

export interface ColoredAddressProps {
  address: Address;
  chain?: Network;
  full?: boolean;
}

const addressCache = new Map<string, { normalized: string; isBech: boolean }>();

function resolveDisplayAddress(address: Address | undefined) {
  if (!address) {
    return { normalized: "No address found", isBech: false };
  }
  const cached = addressCache.get(address);
  if (cached) return cached;

  const prefix = cardano.addressToBech32Prefix(address);
  const normalized = prefix ? hexToBech32(HexString(address), prefix) : address;
  const isBech = prefix ? true : isBech32(normalized);
  const entry = { normalized, isBech };
  if (addressCache.size >= 512) addressCache.clear();
  addressCache.set(address, entry);
  return entry;
}

export default function ColoredAddress({
  address,
  chain,
  full = false,
}: ColoredAddressProps) {
  const { normalized: normalizedAddress, isBech } =
    resolveDisplayAddress(address);
  const addressLink = chain
    ? ROUTES.EXPLORER_ADDRESS(chain, normalizedAddress)
    : null;

  let prefix: string;
  let suffix: string;

  if (isBech) {
    if (full) {
      prefix = normalizedAddress.slice(0, -5);
      suffix = normalizedAddress.slice(-5);
    } else {
      prefix = `${normalizedAddress.slice(0, 12)}...${normalizedAddress.slice(-13, -5)}`;
      suffix = normalizedAddress.slice(-5);
    }
  } else {
    if (full) {
      prefix = normalizedAddress;
      suffix = "";
    } else {
      prefix = "";
      suffix = `${normalizedAddress.slice(0, 7)}...${normalizedAddress.slice(-7)}`;
    }
  }

  return (
    <div className="flex items-center">
      {addressLink ? (
        <a
          href={addressLink}
          className="group inline-flex items-center font-mono text-xs text-p-secondary hover:underline"
          title={normalizedAddress}
        >
          <span>{prefix}</span>
          {suffix && (
            <span className="bg-gradient-to-r from-purple-500 to-orange-500 bg-clip-text font-bold text-transparent group-hover:underline">
              {suffix}
            </span>
          )}
        </a>
      ) : (
        <>
          <span className="font-mono text-xs text-p-secondary">{prefix}</span>
          {suffix && (
            <span className="bg-gradient-to-r from-purple-500 to-orange-500 bg-clip-text font-mono text-xs font-bold text-transparent">
              {suffix}
            </span>
          )}
        </>
      )}
      <CopyButton text={normalizedAddress} size={12} />
    </div>
  );
}
