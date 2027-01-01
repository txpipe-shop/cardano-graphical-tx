"use client";
import { useEffect, useState } from "react";

export interface DetailTab {
  key: string;
  title: string;
  content: React.ReactNode;
}

interface DetailTabsProps {
  tabs: DetailTab[];
  defaultTab: string;
  activeTab?: string;
  onTabChange?: (key: string) => void;
  ariaLabel?: string;
}

export function DetailTabs({
  tabs,
  defaultTab,
  activeTab,
  onTabChange,
  ariaLabel = "Detail tabs",
}: Readonly<DetailTabsProps>) {
  const [active, setActive] = useState(activeTab ?? defaultTab);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (activeTab) setActive(activeTab);
  }, [activeTab]);

  const selectTab = (key: string) => {
    setActive(key);
    onTabChange?.(key);
  };

  const activeTabObj = tabs.find((t) => t.key === active) ?? tabs[0];

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (index + delta + tabs.length) % tabs.length;
    const nextTab = tabs[nextIndex];
    if (!nextTab) return;
    selectTab(nextTab.key);
    const tabButtons =
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
        '[role="tab"]',
      );
    tabButtons?.[nextIndex]?.focus();
  };

  return (
    <div className="flex flex-1 min-h-0 w-full flex-col space-y-4">
      <div
        role="tablist"
        aria-label={ariaLabel}
        aria-orientation="horizontal"
        className="relative flex p-1 h-fit gap-2 items-center overflow-x-auto bg-transparent rounded-medium w-full flex-wrap md:flex-nowrap"
      >
        {tabs.map((t, index) => {
          const isSelected = t.key === activeTabObj?.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              data-selected={isSelected || undefined}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => selectTab(t.key)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              className={`z-0 flex relative justify-center items-center cursor-pointer transition-colors px-3 py-1 rounded border border-border h-full w-auto md:w-full text-sm font-medium text-p-primary ${isSelected ? "bg-background dark:bg-default shadow-small" : "bg-surface hover:opacity-80"}`}
            >
              {t.title}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" className="flex min-h-0 flex-1 flex-col p-0">
        {activeTabObj?.content}
      </div>
    </div>
  );
}
