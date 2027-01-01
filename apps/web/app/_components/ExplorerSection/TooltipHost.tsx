"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface TooltipState {
  content: string;
  top: number;
  left: number;
  below: boolean;
  triggerEl: HTMLElement;
}

export default function TooltipHost() {
  const tooltipId = useId();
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

    const showFor = (el: HTMLElement, immediate: boolean) => {
      const content = el.getAttribute("data-tooltip");
      if (!content) return;
      if (activeElRef.current === el) return;

      clearTimer();
      activeElRef.current = el;
      const delay = immediate
        ? 0
        : Number(el.getAttribute("data-tooltip-delay") || "0");

      const display = () => {
        if (activeElRef.current !== el || !el.isConnected) return;
        const rect = el.getBoundingClientRect();
        const left = Math.min(
          Math.max(rect.left + rect.width / 2, 16),
          window.innerWidth - 16,
        );
        const below = rect.top < 40;
        const top = below ? rect.bottom + 8 : rect.top - 8;
        setTooltip({ content, top, left, below, triggerEl: el });
      };

      if (delay > 0) {
        setTooltip(null);
        timerRef.current = setTimeout(display, delay);
      } else {
        display();
      }
    };

    const handleMouseOver = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const trigger = target.closest<HTMLElement>("[data-tooltip]");
      if (trigger) {
        showFor(trigger, false);
      }
    };

    const handleFocusIn = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const trigger = target.closest<HTMLElement>("[data-tooltip]");
      if (trigger) {
        showFor(trigger, true);
      }
    };

    const handleLeave = (event: Event) => {
      const active = activeElRef.current;
      if (!active) return;
      const target = event.target;
      if (!(target instanceof Element) || !active.contains(target)) return;
      const related = (event as MouseEvent | FocusEvent).relatedTarget;
      if (related instanceof Element) {
        const nextTrigger = related.closest<HTMLElement>("[data-tooltip]");
        if (nextTrigger === active) return;
        if (nextTrigger) {
          showFor(nextTrigger, event.type === "focusout");
          return;
        }
      }
      hide();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };

    document.addEventListener("mouseover", handleMouseOver);
    document.addEventListener("mouseout", handleLeave);
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("focusout", handleLeave);
    document.addEventListener("scroll", hide, true);
    document.addEventListener("mousedown", hide);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("blur", hide);

    return () => {
      clearTimer();
      document.removeEventListener("mouseover", handleMouseOver);
      document.removeEventListener("mouseout", handleLeave);
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("focusout", handleLeave);
      document.removeEventListener("scroll", hide, true);
      document.removeEventListener("mousedown", hide);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("blur", hide);
    };
  }, []);

  const triggerEl = tooltip?.triggerEl;

  useLayoutEffect(() => {
    if (!triggerEl || !triggerEl.isConnected) return;

    const existing = (triggerEl.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter(Boolean);
    if (!existing.includes(tooltipId)) {
      existing.push(tooltipId);
      triggerEl.setAttribute("aria-describedby", existing.join(" "));
    }

    return () => {
      const remaining = (triggerEl.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter((token) => token && token !== tooltipId);
      if (remaining.length > 0) {
        triggerEl.setAttribute("aria-describedby", remaining.join(" "));
      } else {
        triggerEl.removeAttribute("aria-describedby");
      }
    };
  }, [triggerEl, tooltipId]);

  if (!tooltip) return null;

  return createPortal(
    <span
      id={tooltipId}
      role="tooltip"
      className={`pointer-events-none fixed z-50 -translate-x-1/2 rounded-medium border border-border bg-content1 px-2.5 py-1 text-tiny text-foreground shadow-small${tooltip.below ? "" : " -translate-y-full"}`}
      style={{ top: tooltip.top, left: tooltip.left }}
    >
      {tooltip.content}
    </span>,
    document.body,
  );
}
