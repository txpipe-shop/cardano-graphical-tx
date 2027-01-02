"use client";

import {
  assetNameFromUnit,
  policyFromUnit,
  type Unit,
  type Value,
} from "@laceanatomy/types";
import type { Network } from "@laceanatomy/types/cardano";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import toast from "react-hot-toast";
import { ROUTES } from "~/app/_utils/constants";

export interface TokenPillProps {
  unit: Unit;
  amount: bigint;
  chain: Network;
  mint?: Value;
}

const MENU_ITEMS = [
  { key: "unit", label: "Copy unit" },
  { key: "policy", label: "Copy policy" },
  { key: "name", label: "Copy name" },
] as const;

const MENU_GAP = 6;
const VIEWPORT_MARGIN = 8;

type MenuKey = (typeof MENU_ITEMS)[number]["key"];
type FocusTarget = "first" | "last";

let closeActiveTokenMenu: (() => void) | null = null;

function TokenCopyMenu({
  menuId,
  initialFocus,
  buttonRef,
  onSelect,
  onClose,
}: {
  menuId: string;
  initialFocus: FocusTarget;
  buttonRef: React.RefObject<HTMLButtonElement | null>;
  onSelect: (key: MenuKey) => void;
  onClose: (restoreFocus: boolean) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const initialIndex = initialFocus === "last" ? MENU_ITEMS.length - 1 : 0;
  const [focusedIndex, setFocusedIndex] = useState(initialIndex);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    positioned: boolean;
  }>({ top: 0, left: 0, positioned: false });
  const hasFocusedRef = useRef(false);

  useEffect(() => {
    const closeSelf = () => onClose(false);
    closeActiveTokenMenu = closeSelf;
    return () => {
      if (closeActiveTokenMenu === closeSelf) {
        closeActiveTokenMenu = null;
      }
    };
  }, [onClose]);

  useLayoutEffect(() => {
    const triggerRect = buttonRef.current?.getBoundingClientRect();
    const menuRect = menuRef.current?.getBoundingClientRect();
    if (!triggerRect || !menuRect) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const belowTop = triggerRect.bottom + MENU_GAP;
    const aboveTop = triggerRect.top - MENU_GAP - menuRect.height;
    const spaceBelow = vh - VIEWPORT_MARGIN - belowTop;
    const spaceAbove = triggerRect.top - MENU_GAP - VIEWPORT_MARGIN;

    let top: number;
    if (belowTop + menuRect.height <= vh - VIEWPORT_MARGIN) {
      top = belowTop;
    } else if (aboveTop >= VIEWPORT_MARGIN) {
      top = aboveTop;
    } else {
      top = spaceAbove > spaceBelow ? aboveTop : belowTop;
    }

    const maxTop = Math.max(
      VIEWPORT_MARGIN,
      vh - VIEWPORT_MARGIN - menuRect.height,
    );
    top = Math.min(Math.max(top, VIEWPORT_MARGIN), maxTop);

    const maxLeft = Math.max(
      VIEWPORT_MARGIN,
      vw - VIEWPORT_MARGIN - menuRect.width,
    );
    const left = Math.min(
      Math.max(triggerRect.right - menuRect.width, VIEWPORT_MARGIN),
      maxLeft,
    );

    setPos({ top, left, positioned: true });
  }, [buttonRef]);

  useEffect(() => {
    if (!pos.positioned || hasFocusedRef.current) return;
    hasFocusedRef.current = true;
    itemRefs.current[initialIndex]?.focus({ preventScroll: true });
  }, [pos.positioned, initialIndex]);

  useEffect(() => {
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        menuRef.current?.contains(target) ||
        buttonRef.current?.contains(target)
      ) {
        return;
      }
      onClose(false);
    };

    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target as Node;
      if (
        menuRef.current?.contains(target) ||
        buttonRef.current?.contains(target)
      ) {
        return;
      }
      onClose(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose(true);
      }
    };

    const handleScroll = (event: Event) => {
      if (
        event.target instanceof Node &&
        menuRef.current?.contains(event.target)
      ) {
        return;
      }
      onClose(menuRef.current?.contains(document.activeElement) ?? false);
    };

    const handleResize = () =>
      onClose(menuRef.current?.contains(document.activeElement) ?? false);

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);

    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [buttonRef, onClose]);

  const moveFocus = (nextIndex: number) => {
    setFocusedIndex(nextIndex);
    itemRefs.current[nextIndex]?.focus({ preventScroll: true });
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus((focusedIndex + 1) % MENU_ITEMS.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus((focusedIndex - 1 + MENU_ITEMS.length) % MENU_ITEMS.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveFocus(0);
    } else if (event.key === "End") {
      event.preventDefault();
      moveFocus(MENU_ITEMS.length - 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    } else if (event.key === "Tab") {
      buttonRef.current?.focus({ preventScroll: true });
      onClose(false);
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      id={menuId}
      role="menu"
      aria-label="Token copy options"
      onKeyDown={handleMenuKeyDown}
      className="fixed z-50 max-h-[calc(100vh-16px)] min-w-[120px] overflow-y-auto rounded-large border border-border bg-content1 p-1 text-foreground shadow-medium"
      style={{
        top: pos.top,
        left: pos.left,
        visibility: pos.positioned ? "visible" : "hidden",
      }}
    >
      {MENU_ITEMS.map((item, index) => (
        <button
          key={item.key}
          ref={(el) => {
            itemRefs.current[index] = el;
          }}
          type="button"
          role="menuitem"
          tabIndex={index === focusedIndex ? 0 : -1}
          onClick={() => onSelect(item.key)}
          className="flex w-full items-center rounded-small px-2 py-1.5 text-left text-small text-foreground transition-colors hover:bg-default-100 focus:bg-default-100 focus:outline-none"
        >
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

export default function TokenPill({
  unit,
  amount,
  mint = {},
  chain,
}: TokenPillProps) {
  const menuId = useId();
  const [openRequest, setOpenRequest] = useState<{
    initialFocus: FocusTarget;
  } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuOpen = openRequest !== null;

  const state =
    mint[unit] === undefined ? "default" : mint[unit] > 0n ? "mint" : "burn";

  const rawPolicy = String(policyFromUnit(unit));
  const rawName = String(assetNameFromUnit(unit));
  const displayUnit = unit === "lovelace" ? unit : `0x${unit}`;
  const displayName = Buffer.from(rawName, "hex").toString("ascii");

  const openMenu = useCallback((initialFocus: FocusTarget) => {
    closeActiveTokenMenu?.();
    setOpenRequest({ initialFocus });
  }, []);

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpenRequest(null);
    if (restoreFocus) {
      buttonRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const handleToggle = () => {
    if (menuOpen) {
      closeMenu(false);
      return;
    }
    openMenu("first");
  };

  const handleTriggerKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
  ) => {
    if (!menuOpen && event.key === "ArrowDown") {
      event.preventDefault();
      openMenu("first");
    } else if (!menuOpen && event.key === "ArrowUp") {
      event.preventDefault();
      openMenu("last");
    } else if (menuOpen && event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    }
  };

  const handleCopyAction = (key: MenuKey) => {
    const value =
      key === "unit" ? String(unit) : key === "policy" ? rawPolicy : rawName;
    if (navigator?.clipboard?.writeText) {
      void navigator.clipboard.writeText(value).then(() =>
        toast(`Copied ${value}`, {
          style: {
            fontSize: "1rem",
            maxWidth: "700px",
            wordBreak: "break-all",
          },
        }),
      );
    }
    closeMenu(true);
  };

  const stateClasses = {
    mint: "border-success/30 bg-success/10 text-success",
    burn: "border-danger/30 bg-danger/10 text-danger",
    default: "border-border bg-surface text-p-primary",
  };

  return (
    <div
      data-tooltip={displayUnit}
      data-tooltip-delay="150"
      className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs shadow-sm transition-colors ${stateClasses[state]}`}
    >
      {unit !== "lovelace" ? (
        <a
          href={ROUTES.EXPLORER_TOKEN(chain, unit)}
          className="font-semibold hover:underline"
        >
          {displayName}
        </a>
      ) : (
        <span className="font-semibold">{displayName}</span>
      )}
      <span className="font-mono text-[11px] opacity-90">{String(amount)}</span>
      <div className="flex items-center gap-1 text-[10px] text-p-secondary">
        <button
          ref={buttonRef}
          type="button"
          aria-label="Copy options"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          onClick={handleToggle}
          onKeyDown={handleTriggerKeyDown}
          className="ml-1 rounded-full p-1 text-p-secondary transition hover:bg-explorer-row hover:text-p-primary"
        >
          <DotsIcon />
        </button>
        {openRequest && (
          <TokenCopyMenu
            menuId={menuId}
            initialFocus={openRequest.initialFocus}
            buttonRef={buttonRef}
            onSelect={handleCopyAction}
            onClose={closeMenu}
          />
        )}
      </div>
    </div>
  );
}

function DotsIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </svg>
  );
}
