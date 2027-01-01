import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DetailTabs } from "./DetailTabs";

function extractAttrs(
  html: string,
  tag: string,
): Array<Record<string, string>> {
  const results: Array<Record<string, string>> = [];
  const tagRegex = new RegExp(`<${tag}\\b([^>]*)>`, "gi");
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(html)) !== null) {
    const attrString = match[1] ?? "";
    const attrs: Record<string, string> = {};
    const attrRegex = /([a-zA-Z0-9:-]+)(?:="([^"]*)")?/g;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRegex.exec(attrString)) !== null) {
      const name = attrMatch[1];
      if (!name) continue;
      attrs[name] = attrMatch[2] ?? "";
    }
    results.push(attrs);
  }
  return results;
}

describe("DetailTabs SSR accessibility", () => {
  it("renders unique IDs, matching ARIA links, tabIndex=0 panels, and active-only content across two instances", () => {
    const html = renderToStaticMarkup(
      createElement(
        "div",
        null,
        createElement(DetailTabs, {
          defaultTab: "History",
          ariaLabel: "First tabs",
          tabs: [
            { key: "Holders", title: "Holders", content: "FIRST_HOLDERS" },
            { key: "History", title: "History", content: "FIRST_HISTORY" },
          ],
        }),
        createElement(DetailTabs, {
          defaultTab: "Overview",
          ariaLabel: "Second tabs",
          tabs: [
            { key: "Overview", title: "Overview", content: "SECOND_OVERVIEW" },
            { key: "Scripts", title: "Scripts", content: "SECOND_SCRIPTS" },
          ],
        }),
      ),
    );

    const tabs = extractAttrs(html, "button").filter(
      (attrs) => attrs.role === "tab",
    );
    const panels = extractAttrs(html, "div").filter(
      (attrs) => attrs.role === "tabpanel",
    );

    expect(tabs).toHaveLength(4);
    expect(panels).toHaveLength(2);

    const tabIds = tabs.map((t) => t.id ?? "");
    const panelIds = panels.map((p) => p.id ?? "");
    expect(tabIds.every((id) => id.length > 0)).toBe(true);
    expect(panelIds.every((id) => id.length > 0)).toBe(true);
    expect(new Set([...tabIds, ...panelIds]).size).toBe(6);

    const selectedTabs = tabs.filter((t) => t["aria-selected"] === "true");
    const unselectedTabs = tabs.filter((t) => t["aria-selected"] === "false");
    expect(selectedTabs).toHaveLength(2);
    expect(unselectedTabs).toHaveLength(2);

    for (const tab of unselectedTabs) {
      expect(tab["aria-controls"]).toBeUndefined();
      expect(tab.tabindex).toBe("-1");
    }

    for (let i = 0; i < 2; i += 1) {
      const tab = selectedTabs[i]!;
      const panel = panels[i]!;
      expect(tab["aria-controls"]).toBe(panel.id);
      expect(panel["aria-labelledby"]).toBe(tab.id);
      expect(panel.tabindex).toBe("0");
    }

    expect(html).toContain("FIRST_HISTORY");
    expect(html).toContain("SECOND_OVERVIEW");
    expect(html).not.toContain("FIRST_HOLDERS");
    expect(html).not.toContain("SECOND_SCRIPTS");
  });
});
