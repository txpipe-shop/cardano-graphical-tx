"use client";

import {
  assetNameFromUnit,
  policyFromUnit,
  type Unit,
  type Value,
} from "@laceanatomy/types";
import type { Network } from "@laceanatomy/types/cardano";
import { useEffect, useRef, useState } from "react";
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

type MenuKey = (typeof MENU_ITEMS)[number]["key"];

function TokenCopyMenu({
  menuPos,
  buttonRef,
  onSelect,
  onClose,
}: {
  menuPos: { top: number; right: number };
  buttonRef: React.RefObject<HTMLButtonElement | null>;
  onSelect: (key: MenuKey) => void;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        menuRef.current?.contains(target) ||
        buttonRef.current?.contains(target)
      ) {
        return;
      }
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);

    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
    };
  }, [buttonRef, onClose]);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Token copy options"
      className="fixed z-50 min-w-[120px] rounded-large border border-border bg-content1 p-1 text-foreground shadow-medium"
      style={{ top: menuPos.top, right: menuPos.right }}
    >
      {MENU_ITEMS.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          onClick={() => onSelect(item.key)}
          className="flex w-full items-center rounded-small px-2 py-1.5 text-left text-small text-foreground transition-colors hover:bg-default-100"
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
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(
    null,
  );
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuOpen = menuPos !== null;

  const state =
    mint[unit] === undefined ? "default" : mint[unit] > 0n ? "mint" : "burn";

  const rawPolicy = String(policyFromUnit(unit));
  const rawName = String(assetNameFromUnit(unit));
  const displayUnit = unit === "lovelace" ? unit : `0x${unit}`;
  const displayName = Buffer.from(rawName, "hex").toString("ascii");

  const handleToggle = () => {
    if (menuOpen) {
      setMenuPos(null);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setMenuPos({
      top: rect.bottom + 6,
      right: Math.max(window.innerWidth - rect.right, 8),
    });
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
    setMenuPos(null);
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
          onClick={handleToggle}
          className="ml-1 rounded-full p-1 text-p-secondary transition hover:bg-explorer-row hover:text-p-primary"
        >
          <DotsIcon />
        </button>
        {menuPos && (
          <TokenCopyMenu
            menuPos={menuPos}
            buttonRef={buttonRef}
            onSelect={handleCopyAction}
            onClose={() => setMenuPos(null)}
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
