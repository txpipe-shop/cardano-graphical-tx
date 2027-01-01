"use client";

import Link from "next/link";
import { useConfigs } from "~/app/_contexts";
import { ROUTES } from "~/app/_utils";

export const ExplorerButton = () => {
  const { configs } = useConfigs();
  const network = configs.net;

  return (
    <Link
      className="inline-flex items-center justify-center box-border select-none whitespace-nowrap font-normal subpixel-antialiased cursor-pointer min-w-20 h-10 gap-2 rounded-medium transition bg-default/40 text-default-700 hover:opacity-hover active:scale-[0.97] px-2 py-2 font-mono text-sm shadow-md md:p-5 md:text-lg"
      href={ROUTES.EXPLORER_TXS(network)}
    >
      <span className="bg-gradient-to-r from-purple-500 to-orange-500 bg-clip-text font-mono text-lg font-bold text-transparent">
        Explorer
      </span>
      <span className="ml-1 hidden rounded-full bg-orange-400/20 px-1.5 py-0.5 text-xs font-semibold text-orange-500 md:inline">
        beta
      </span>
    </Link>
  );
};
