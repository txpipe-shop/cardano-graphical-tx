"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface TooltipState {
  content: string;
  top: number;
  left: number;
}

export default function TooltipHost() {
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const hide = () => {
      clearTimer();
      activeElRef.current = null;
      setTooltip(null);
    };

    const showFor = (el: HTMLElement) => {
      const content = el.getAttribute("data-tooltip");
      if (!content) return;
      if (activeElRef.current === el) return;

      clearTimer();
      activeElRef.current = el;
      const delay = Number(el.getAttribute("data-tooltip-delay") || "0");

      const display = () => {
        if (activeElRef.current !== el || !el.isConnected) return;
        const rect = el.getBoundingClientRect();
        const left = Math.min(
          Math.max(rect.left + rect.width / 2, 16),
          window.innerWidth - 16,
        );
        const top = Math.max(rect.top - 8, 8);
        setTooltip({ content, top, left });
      };

      if (delay > 0) {
        timerRef.current = setTimeout(display, delay);
      } else {
        display();
      }
    };

    const handleEnter = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const trigger = target.closest<HTMLElement>("[data-tooltip]");
      if (trigger) {
        showFor(trigger);
      }
    };

    const handleLeave = (event: Event) => {
      const active = activeElRef.current;
      if (!active) return;
      const related = (event as MouseEvent | FocusEvent).relatedTarget;
      if (related instanceof Element) {
        const nextTrigger = related.closest<HTMLElement>("[data-tooltip]");
        if (nextTrigger === active) return;
        if (nextTrigger) {
          showFor(nextTrigger);
          return;
        }
      }
      hide();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };

    document.addEventListener("mouseover", handleEnter);
    document.addEventListener("mouseout", handleLeave);
    document.addEventListener("focusin", handleEnter);
    document.addEventListener("focusout", handleLeave);
    document.addEventListener("scroll", hide, true);
    document.addEventListener("mousedown", hide);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      clearTimer();
      document.removeEventListener("mouseover", handleEnter);
      document.removeEventListener("mouseout", handleLeave);
      document.removeEventListener("focusin", handleEnter);
      document.removeEventListener("focusout", handleLeave);
      document.removeEventListener("scroll", hide, true);
      document.removeEventListener("mousedown", hide);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  if (!tooltip) return null;

  return createPortal(
    <span
      role="tooltip"
      className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded-medium border border-border bg-content1 px-2.5 py-1 text-tiny text-foreground shadow-small"
      style={{ top: tooltip.top, left: tooltip.left }}
    >
      {tooltip.content}
    </span>,
    document.body,
  );
}
