"use client";

import { HeroUIProvider } from "@heroui/react";
import TooltipHost from "./_components/ExplorerSection/TooltipHost";
import { ConfigsProvider, GraphicalProvider, UIProvider } from "./_contexts";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ConfigsProvider>
      <GraphicalProvider>
        <UIProvider>
          <HeroUIProvider>
            {children}
            <TooltipHost />
          </HeroUIProvider>
        </UIProvider>
      </GraphicalProvider>
    </ConfigsProvider>
  );
}
