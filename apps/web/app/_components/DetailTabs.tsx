"use client";
import { useEffect, useId, useRef, useState } from "react";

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

const TABBABLE_SELECTOR =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, iframe, [contenteditable]:not([contenteditable="false"]), [tabindex]:not([tabindex="-1"])';

function containsTabbableDescendant(panel: HTMLElement): boolean {
  const candidates = panel.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR);
  for (const el of candidates) {
    if (el.tabIndex < 0) continue;
    if (el.closest("[hidden], [inert]")) continue;
    if (el.getAttribute("aria-hidden") === "true") continue;
    if (typeof el.checkVisibility === "function" && !el.checkVisibility()) {
      continue;
    }
    return true;
  }
  return false;
}

export function DetailTabs({
  tabs,
  defaultTab,
  activeTab,
  onTabChange,
  ariaLabel = "Detail tabs",
}: Readonly<DetailTabsProps>) {
  const baseId = useId();
  const [active, setActive] = useState(activeTab ?? defaultTab);
  const [hasTabbableChild, setHasTabbableChild] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (activeTab) setActive(activeTab);
  }, [activeTab]);

  const selectTab = (key: string) => {
    setActive(key);
    onTabChange?.(key);
  };

  const activeTabObj = tabs.find((t) => t.key === active) ?? tabs[0];
  const activeKey = activeTabObj?.key;

  const tabId = (key: string) => `${baseId}-tab-${encodeURIComponent(key)}`;
  const panelId = (key: string) =>
    `${baseId}-tabpanel-${encodeURIComponent(key)}`;

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;

    const update = () => {
      const next = containsTabbableDescendant(panel);
      setHasTabbableChild((prev) => (prev === next ? prev : next));
    };

    update();
    const observer = new MutationObserver(update);
    observer.observe(panel, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "disabled",
        "tabindex",
        "href",
        "hidden",
        "inert",
        "aria-hidden",
        "class",
        "style",
      ],
    });
    return () => observer.disconnect();
  }, [activeKey]);

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex: number;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % tabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextTab = tabs[nextIndex];
    if (!nextTab) return;
    selectTab(nextTab.key);
    const tabButtons = event.currentTarget
      .closest('[role="tablist"]')
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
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
              id={tabId(t.key)}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={isSelected ? panelId(t.key) : undefined}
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
      <div
        ref={panelRef}
        id={activeTabObj ? panelId(activeTabObj.key) : undefined}
        role="tabpanel"
        aria-labelledby={activeTabObj ? tabId(activeTabObj.key) : undefined}
        tabIndex={hasTabbableChild ? undefined : 0}
        className="flex min-h-0 flex-1 flex-col p-0"
      >
        {activeTabObj?.content}
      </div>
    </div>
  );
}
