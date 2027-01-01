import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getCanonicalFixtures } from "./fixtures.mjs";
import { startBenchServer } from "./server-harness.mjs";

interface CdpMessage {
  id?: number;
  result?: unknown;
  error?: { message?: string };
}

interface Rect {
  top: number;
  right: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
}

const KEY_DEFS: Record<
  string,
  { code: string; keyCode: number; text?: string }
> = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Escape: { code: "Escape", keyCode: 27 },
  Tab: { code: "Tab", keyCode: 9 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  Home: { code: "Home", keyCode: 36 },
  End: { code: "End", keyCode: 35 },
  PageDown: { code: "PageDown", keyCode: 34 },
};

function findChromeBinary(): string {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Chrome binary not found. Tried: ${candidates.join(", ")}. Set CHROME_PATH.`,
  );
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      server.close(() => {
        if (!addr || typeof addr === "string") {
          reject(new Error("Could not allocate port for Chrome"));
          return;
        }
        resolve(addr.port);
      });
    });
  });
}

async function waitForJsonEndpoint(
  port: number,
  timeoutMs = 15_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const targets = (await res.json()) as Array<{
          type?: string;
          webSocketDebuggerUrl?: string;
        }>;
        const page = targets.find(
          (t) => t.type === "page" && t.webSocketDebuggerUrl,
        );
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
    } catch {
      // Chrome debugging port not ready yet.
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(
    `Timed out waiting for Chrome DevTools endpoint on port ${port}`,
  );
}

class CdpSession {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (err: Error) => void }
  >();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      const raw = typeof event.data === "string" ? event.data : "";
      if (!raw) return;
      const msg = JSON.parse(raw) as CdpMessage;
      if (msg.id === undefined) return;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        entry.reject(new Error(msg.error.message ?? "CDP error"));
      } else {
        entry.resolve(msg.result);
      }
    });
  }

  static async connect(wsUrl: string): Promise<CdpSession> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener(
        "error",
        () =>
          reject(new Error(`Failed to connect to CDP WebSocket at ${wsUrl}`)),
        { once: true },
      );
    });
    return new CdpSession(ws);
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<T>(expression: string): Promise<T> {
    const res = (await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as {
      result?: { value?: T };
      exceptionDetails?: {
        text?: string;
        exception?: { description?: string };
      };
    };
    if (res.exceptionDetails) {
      const detail =
        res.exceptionDetails.exception?.description ??
        res.exceptionDetails.text ??
        "Evaluation failed";
      throw new Error(detail);
    }
    return res.result?.value as T;
  }

  async setViewport(width: number, height: number): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 768,
    });
  }

  async navigate(url: string, waitSelector: string): Promise<void> {
    await this.send("Page.navigate", { url });
    await this.waitFor(
      `document.readyState === "complete" && (() => {
        const el = document.querySelector(${JSON.stringify(waitSelector)});
        return Boolean(el && Object.keys(el).some((k) => k.startsWith("__reactProps$")));
      })()`,
      15_000,
    );
    await this.evaluate(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    );
  }

  async pressKey(key: string, shift = false): Promise<void> {
    const def = KEY_DEFS[key];
    if (!def) throw new Error(`Unsupported key: ${key}`);
    const modifiers = shift ? 8 : 0;
    await this.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      code: def.code,
      windowsVirtualKeyCode: def.keyCode,
      nativeVirtualKeyCode: def.keyCode,
      modifiers,
      ...(def.text ? { text: def.text, unmodifiedText: def.text } : {}),
    });
    await this.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code: def.code,
      windowsVirtualKeyCode: def.keyCode,
      nativeVirtualKeyCode: def.keyCode,
      modifiers,
    });
  }

  async waitFor(expression: string, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ok = await this.evaluate<boolean>(expression);
      if (ok) return;
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error(`Timed out waiting for condition: ${expression}`);
  }

  close(): void {
    this.ws.close();
  }
}

function expectedClipboard(
  displayUnit: string,
  action: "unit" | "policy" | "name",
): string {
  const unit = displayUnit.startsWith("0x")
    ? displayUnit.slice(2)
    : displayUnit;
  if (action === "unit") return unit;
  if (action === "policy") return unit.slice(0, 56);
  return unit.slice(56);
}

const fixtures = getCanonicalFixtures();
const heavyFixture = fixtures.find((f) => f.name === "heavy-all-features")!;
const simpleFixture = fixtures.find((f) => f.name === "simple-transfer")!;

describe("transaction page browser interactions", () => {
  let server: Awaited<ReturnType<typeof startBenchServer>>;
  let chrome: ChildProcess;
  let profileDir: string;
  let cdp: CdpSession;

  beforeAll(async () => {
    const txMap = new Map(fixtures.map((f) => [f.hash, f]));
    server = await startBenchServer({
      lookupTx: (hash: string) => txMap.get(hash),
      readyPath: `/explorer/mainnet/txs/${simpleFixture.hash}`,
    });

    const port = await getFreePort();
    profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "lace-interactions-"));
    chrome = spawn(
      findChromeBinary(),
      [
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profileDir}`,
        "about:blank",
      ],
      {
        stdio: "ignore",
        env: { ...process.env, TZ: "UTC" },
      },
    );

    const wsUrl = await waitForJsonEndpoint(port);
    cdp = await CdpSession.connect(wsUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Page.bringToFront");
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
        window.__copied = [];
        const stubClipboard = {
          writeText(text) {
            window.__copied.push(String(text));
            return Promise.resolve();
          }
        };
        try {
          Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            get() { return stubClipboard; }
          });
        } catch {}
      `,
    });
  }, 60_000);

  afterAll(async () => {
    cdp?.close();
    if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (chrome.exitCode === null && chrome.signalCode === null) {
            chrome.kill("SIGKILL");
          }
        }, 5_000);
        chrome.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
        chrome.kill("SIGTERM");
      });
    }
    if (profileDir) {
      fs.rmSync(profileDir, { recursive: true, force: true });
    }
    await server?.close();
  }, 30_000);

  it("Q1: token copy menu supports keyboard focus entry, arrow/home/end navigation, Escape return, single open menu, Tab exit, and exact clipboard actions", async () => {
    await cdp.setViewport(1280, 800);
    await cdp.navigate(
      `${server.baseUrl}/explorer/mainnet/txs/${heavyFixture.hash}`,
      'button[aria-label="Copy options"]',
    );

    const units = await cdp.evaluate<string[]>(`
      (() => {
        const visible = [...document.querySelectorAll('button[aria-label="Copy options"]')]
          .filter((b) => b.checkVisibility());
        window.__testTriggers = visible;
        return visible.slice(0, 2).map((b) => b.closest('[data-tooltip]')?.getAttribute('data-tooltip') ?? '');
      })()
    `);
    expect(units.length).toBe(2);
    const unit0 = units[0]!;
    const unit1 = units[1]!;
    expect(unit0.startsWith("0x")).toBe(true);
    expect(unit1.startsWith("0x")).toBe(true);

    // Enter opens menu, focuses first item, links aria-controls/aria-expanded.
    await cdp.evaluate("window.__testTriggers[0].focus()");
    await cdp.pressKey("Enter");
    await cdp.waitFor(
      "document.querySelectorAll('[role=\"menu\"]').length === 1",
    );

    const openState = await cdp.evaluate<{
      menuCount: number;
      expanded: string | null;
      controlsMatchesId: boolean;
      activeText: string | null;
      activeRole: string | null;
    }>(`
      (() => {
        const menu = document.querySelector('[role="menu"]');
        const trigger = window.__testTriggers[0];
        return {
          menuCount: document.querySelectorAll('[role="menu"]').length,
          expanded: trigger.getAttribute('aria-expanded'),
          controlsMatchesId: Boolean(menu && trigger.getAttribute('aria-controls') === menu.id),
          activeText: document.activeElement?.textContent?.trim() ?? null,
          activeRole: document.activeElement?.getAttribute('role') ?? null,
        };
      })()
    `);
    expect(openState).toEqual({
      menuCount: 1,
      expanded: "true",
      controlsMatchesId: true,
      activeText: "Copy unit",
      activeRole: "menuitem",
    });

    // ArrowDown, ArrowDown, ArrowDown (wrap), ArrowUp, Home, End.
    const steps: Array<[string, string]> = [
      ["ArrowDown", "Copy policy"],
      ["ArrowDown", "Copy name"],
      ["ArrowDown", "Copy unit"],
      ["ArrowUp", "Copy name"],
      ["Home", "Copy unit"],
      ["End", "Copy name"],
    ];
    for (const [key, expectedLabel] of steps) {
      await cdp.pressKey(key);
      const label = await cdp.evaluate<string | null>(
        "document.activeElement?.textContent?.trim() ?? null",
      );
      expect(label).toBe(expectedLabel);
    }

    // Escape closes menu and returns focus to trigger 0.
    await cdp.pressKey("Escape");
    await cdp.waitFor(
      "document.querySelectorAll('[role=\"menu\"]').length === 0",
    );
    const afterEscape = await cdp.evaluate<{
      expanded: string | null;
      focusedTrigger0: boolean;
    }>(`({
      expanded: window.__testTriggers[0].getAttribute('aria-expanded'),
      focusedTrigger0: document.activeElement === window.__testTriggers[0],
    })`);
    expect(afterEscape).toEqual({ expanded: "false", focusedTrigger0: true });

    // Select all 3 actions by keyboard and verify exact clipboard values + toast + focus return.
    const actions: Array<{ key: "unit" | "policy" | "name"; downs: number }> = [
      { key: "unit", downs: 0 },
      { key: "policy", downs: 1 },
      { key: "name", downs: 2 },
    ];
    for (const action of actions) {
      const expected = expectedClipboard(unit0, action.key);
      await cdp.evaluate(
        "window.__copied = []; window.__testTriggers[0].focus()",
      );
      await cdp.pressKey("Enter");
      await cdp.waitFor(
        "document.querySelectorAll('[role=\"menu\"]').length === 1",
      );
      for (let i = 0; i < action.downs; i += 1) {
        await cdp.pressKey("ArrowDown");
      }
      await cdp.pressKey("Enter");
      await cdp.waitFor(
        `document.querySelectorAll('[role="menu"]').length === 0 && window.__copied.length === 1`,
      );
      await cdp.waitFor(
        `document.body.innerText.includes(${JSON.stringify(`Copied ${expected}`)})`,
      );
      const result = await cdp.evaluate<{
        copied: string[];
        focusedTrigger0: boolean;
      }>(`({
        copied: window.__copied,
        focusedTrigger0: document.activeElement === window.__testTriggers[0],
      })`);
      expect(result).toEqual({ copied: [expected], focusedTrigger0: true });
    }

    // Opening trigger 2 closes trigger 1 so only 1 menu is open, and copies trigger 2's value.
    await cdp.evaluate(
      "window.__copied = []; window.__testTriggers[0].click()",
    );
    await cdp.waitFor(
      "document.querySelectorAll('[role=\"menu\"]').length === 1",
    );
    await cdp.evaluate("window.__testTriggers[1].focus()");
    await cdp.pressKey("Enter");
    await cdp.waitFor(
      "window.__testTriggers[0].getAttribute('aria-expanded') === 'false' && window.__testTriggers[1].getAttribute('aria-expanded') === 'true'",
    );
    const menuCount = await cdp.evaluate<number>(
      "document.querySelectorAll('[role=\"menu\"]').length",
    );
    expect(menuCount).toBe(1);
    await cdp.pressKey("Enter");
    await cdp.waitFor("window.__copied.length === 1");
    const copied2 = await cdp.evaluate<string[]>("window.__copied");
    expect(copied2).toEqual([expectedClipboard(unit1, "unit")]);

    // Tab closes the menu cleanly and moves focus outside it.
    await cdp.evaluate("window.__testTriggers[0].focus()");
    await cdp.pressKey("Enter");
    await cdp.waitFor(
      "document.querySelectorAll('[role=\"menu\"]').length === 1",
    );
    await cdp.pressKey("Tab");
    await cdp.waitFor(
      "document.querySelectorAll('[role=\"menu\"]').length === 0",
    );
    const afterTab = await cdp.evaluate<boolean>(
      "document.activeElement !== null && document.activeElement !== window.__testTriggers[0] && !document.activeElement.closest('[role=\"menu\"]')",
    );
    expect(afterTab).toBe(true);
  }, 60_000);

  it.each(["scroll", "resize"])(
    "returns token menu focus after %s dismissal",
    async (dismissal) => {
      await cdp.setViewport(1280, 800);
      await cdp.navigate(
        `${server.baseUrl}/explorer/mainnet/txs/${heavyFixture.hash}`,
        'button[aria-label="Copy options"]',
      );
      await cdp.evaluate(`
      window.__dismissTrigger = [...document.querySelectorAll('button[aria-label="Copy options"]')]
        .find((button) => button.checkVisibility());
      window.__dismissTrigger.focus();
    `);
      await cdp.pressKey("Enter");
      await cdp.waitFor(
        "document.activeElement?.getAttribute('role') === 'menuitem'",
      );
      if (dismissal === "scroll") {
        await cdp.pressKey("PageDown");
      } else {
        await cdp.setViewport(1280, 700);
      }
      await cdp.waitFor("!document.querySelector('[role=\"menu\"]')");
      expect(
        await cdp.evaluate(
          "document.activeElement === window.__dismissTrigger",
        ),
      ).toBe(true);
    },
    30_000,
  );

  it("Q2: token copy menu stays within viewport bounds on desktop and mobile edges and copies all three actions", async () => {
    const scenarios = [
      {
        name: "desktop-bottom",
        width: 1280,
        height: 550,
        pick: "bottom" as const,
      },
      {
        name: "desktop-right",
        width: 1280,
        height: 550,
        pick: "right" as const,
      },
      {
        name: "mobile-bottom",
        width: 375,
        height: 667,
        pick: "bottom" as const,
      },
    ];

    for (const scenario of scenarios) {
      await cdp.setViewport(scenario.width, scenario.height);
      await cdp.navigate(
        `${server.baseUrl}/explorer/mainnet/txs/${heavyFixture.hash}`,
        'button[aria-label="Copy options"]',
      );

      const displayUnit = await cdp.evaluate<string>(`
        (() => {
          const visible = [...document.querySelectorAll('button[aria-label="Copy options"]')]
            .filter((b) => b.checkVisibility());
          let target = visible[0];
          if (${JSON.stringify(scenario.pick)} === "right") {
            let bestRight = -1;
            for (const b of visible) {
              const r = b.getBoundingClientRect();
              if (r.right > bestRight) {
                bestRight = r.right;
                target = b;
              }
            }
          } else {
            target = visible[Math.min(visible.length - 1, Math.floor(visible.length / 2))];
          }
          const rect = target.getBoundingClientRect();
          const targetTop = Math.max(0, window.scrollY + rect.bottom - (window.innerHeight - 16));
          window.scrollTo({ top: targetTop, behavior: "instant" });
          window.__edgeTrigger = target;
          return target.closest('[data-tooltip]')?.getAttribute('data-tooltip') ?? '';
        })()
      `);
      await cdp.evaluate(
        "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      );
      expect(displayUnit.startsWith("0x")).toBe(true);

      const checkBoundsAndCopy = async (action: "unit" | "policy" | "name") => {
        await cdp.evaluate(
          "window.__copied = []; window.__edgeTrigger.click()",
        );
        await cdp.waitFor(
          `(() => {
            const m = document.querySelector('[role="menu"]');
            return Boolean(m && getComputedStyle(m).visibility === 'visible');
          })()`,
        );
        const bounds = await cdp.evaluate<{
          menuRect: Rect;
          itemRects: Rect[];
          vw: number;
          vh: number;
        }>(`
          (() => {
            const menu = document.querySelector('[role="menu"]');
            const items = [...menu.querySelectorAll('[role="menuitem"]')];
            const toRect = (el) => {
              const r = el.getBoundingClientRect();
              return { top: r.top, right: r.right, bottom: r.bottom, left: r.left, width: r.width, height: r.height };
            };
            return {
              menuRect: toRect(menu),
              itemRects: items.map(toRect),
              vw: window.innerWidth,
              vh: window.innerHeight,
            };
          })()
        `);

        expect(bounds.menuRect.top).toBeGreaterThanOrEqual(0);
        expect(bounds.menuRect.left).toBeGreaterThanOrEqual(0);
        expect(bounds.menuRect.right).toBeLessThanOrEqual(bounds.vw);
        expect(bounds.menuRect.bottom).toBeLessThanOrEqual(bounds.vh);
        expect(bounds.itemRects).toHaveLength(3);
        for (const r of bounds.itemRects) {
          expect(r.top).toBeGreaterThanOrEqual(0);
          expect(r.left).toBeGreaterThanOrEqual(0);
          expect(r.right).toBeLessThanOrEqual(bounds.vw);
          expect(r.bottom).toBeLessThanOrEqual(bounds.vh);
        }

        const idx = action === "unit" ? 0 : action === "policy" ? 1 : 2;
        await cdp.evaluate(
          `document.querySelectorAll('[role="menuitem"]')[${idx}].click()`,
        );
        await cdp.waitFor("window.__copied.length === 1");
        const copied = await cdp.evaluate<string[]>("window.__copied");
        expect(copied).toEqual([expectedClipboard(displayUnit, action)]);
      };

      await checkBoundsAndCopy("unit");
      await checkBoundsAndCopy("policy");
      await checkBoundsAndCopy("name");
    }
  }, 60_000);

  it("Q3: focused UTxO reference links expose unique aria-describedby tooltip association and clean up on move, Escape, and blur", async () => {
    await cdp.setViewport(1280, 800);
    await cdp.navigate(
      `${server.baseUrl}/explorer/mainnet/txs/${heavyFixture.hash}`,
      "a[data-tooltip]",
    );

    const refs = await cdp.evaluate<string[]>(`
      (() => {
        const links = [...document.querySelectorAll('a[data-tooltip]')].filter((el) => el.checkVisibility());
        window.__utxoLinks = links.slice(0, 2);
        return window.__utxoLinks.map((el) => el.getAttribute('data-tooltip') ?? '');
      })()
    `);
    expect(refs).toHaveLength(2);
    expect(refs[0]!.length).toBeGreaterThan(0);
    expect(refs[1]!.length).toBeGreaterThan(0);

    // Focus link 1 -> tooltip visible, unique id, link 1 aria-describedby matches.
    await cdp.evaluate(
      "window.__utxoLinks[0].scrollIntoView({ behavior: 'instant', block: 'center' })",
    );
    await cdp.evaluate(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    );
    await cdp.evaluate("window.__utxoLinks[0].focus()");
    await cdp.waitFor(
      "Boolean(document.querySelector('[role=\"tooltip\"]') && window.__utxoLinks[0].getAttribute('aria-describedby'))",
    );
    const state1 = await cdp.evaluate<{
      id: string;
      text: string;
      describedBy: string | null;
    }>(`
      (() => {
        const tip = document.querySelector('[role="tooltip"]');
        return {
          id: tip.id,
          text: tip.textContent ?? '',
          describedBy: window.__utxoLinks[0].getAttribute('aria-describedby'),
        };
      })()
    `);
    expect(state1.id.length).toBeGreaterThan(0);
    expect(state1.text).toBe(refs[0]);
    expect(state1.describedBy?.split(/\s+/)).toContain(state1.id);

    // Move focus to link 2 -> link 1 cleared, link 2 described by tooltip with link 2 text.
    await cdp.evaluate("window.__utxoLinks[1].focus()");
    await cdp.waitFor(
      `document.querySelector('[role="tooltip"]')?.textContent === ${JSON.stringify(refs[1])}`,
    );
    const state2 = await cdp.evaluate<{
      link1DescribedBy: string | null;
      link2DescribedBy: string | null;
      id: string;
    }>(`
      (() => {
        const tip = document.querySelector('[role="tooltip"]');
        return {
          link1DescribedBy: window.__utxoLinks[0].getAttribute('aria-describedby'),
          link2DescribedBy: window.__utxoLinks[1].getAttribute('aria-describedby'),
          id: tip.id,
        };
      })()
    `);
    expect(state2.link1DescribedBy).toBeNull();
    expect(state2.link2DescribedBy?.split(/\s+/)).toContain(state2.id);

    // Escape dismisses tooltip and clears aria-describedby.
    await cdp.pressKey("Escape");
    await cdp.waitFor("!document.querySelector('[role=\"tooltip\"]')");
    const afterEscape = await cdp.evaluate<string | null>(
      "window.__utxoLinks[1].getAttribute('aria-describedby')",
    );
    expect(afterEscape).toBeNull();

    // Moving focus to a non-tooltip element dismisses tooltip and clears aria-describedby.
    await cdp.evaluate("window.__utxoLinks[0].focus()");
    await cdp.waitFor("Boolean(document.querySelector('[role=\"tooltip\"]'))");
    await cdp.evaluate("document.querySelector('[role=\"tab\"]')?.focus()");
    await cdp.waitFor("!document.querySelector('[role=\"tooltip\"]')");
    const afterLeave = await cdp.evaluate<string | null>(
      "window.__utxoLinks[0].getAttribute('aria-describedby')",
    );
    expect(afterLeave).toBeNull();
  }, 60_000);

  it("Q4: DetailTabs links tab/panel ARIA attributes, switches active-only content on ArrowRight, and keeps static panels Tab-focusable", async () => {
    await cdp.setViewport(1280, 800);
    await cdp.navigate(
      `${server.baseUrl}/explorer/mainnet/txs/${simpleFixture.hash}?tab=Overview`,
      '[role="tab"]',
    );

    const overviewState = await cdp.evaluate<{
      tabId: string;
      selected: string | null;
      controls: string | null;
      panelId: string;
      labelledBy: string | null;
      panelTabIndex: string | null;
      hasOverviewText: boolean;
    }>(`
      (() => {
        const tab = [...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent?.trim() === 'Overview');
        const panel = document.querySelector('[role="tabpanel"]');
        return {
          tabId: tab.id,
          selected: tab.getAttribute('aria-selected'),
          controls: tab.getAttribute('aria-controls'),
          panelId: panel.id,
          labelledBy: panel.getAttribute('aria-labelledby'),
          panelTabIndex: panel.getAttribute('tabindex'),
          hasOverviewText: panel.textContent?.includes('Inputs (') ?? false,
        };
      })()
    `);
    expect(overviewState.tabId.length).toBeGreaterThan(0);
    expect(overviewState.panelId.length).toBeGreaterThan(0);
    expect(overviewState.selected).toBe("true");
    expect(overviewState.controls).toBe(overviewState.panelId);
    expect(overviewState.labelledBy).toBe(overviewState.tabId);
    expect(overviewState.panelTabIndex).toBeNull();
    expect(overviewState.hasOverviewText).toBe(true);

    // ArrowRight moves selection and focus to Diagram and unmounts Overview content.
    await cdp.evaluate(
      "[...document.querySelectorAll('[role=\"tab\"]')].find((t) => t.textContent?.trim() === 'Overview').focus()",
    );
    await cdp.pressKey("ArrowRight");
    await cdp.waitFor(
      "document.activeElement?.textContent?.trim() === 'Diagram' && document.activeElement?.getAttribute('aria-selected') === 'true'",
    );
    const diagramState = await cdp.evaluate<{
      tabId: string;
      controls: string | null;
      panelId: string;
      labelledBy: string | null;
      hasOverviewText: boolean;
    }>(`
      (() => {
        const tab = document.activeElement;
        const panel = document.querySelector('[role="tabpanel"]');
        return {
          tabId: tab.id,
          controls: tab.getAttribute('aria-controls'),
          panelId: panel.id,
          labelledBy: panel.getAttribute('aria-labelledby'),
          hasOverviewText: panel.textContent?.includes('Inputs (') ?? false,
        };
      })()
    `);
    expect(diagramState.controls).toBe(diagramState.panelId);
    expect(diagramState.labelledBy).toBe(diagramState.tabId);
    expect(diagramState.hasOverviewText).toBe(false);

    // Static panel (Scripts with no scripts) keeps tabindex="0" and receives focus on Tab.
    await cdp.navigate(
      `${server.baseUrl}/explorer/mainnet/txs/${simpleFixture.hash}?tab=Scripts`,
      '[role="tab"]',
    );
    await cdp.waitFor(
      "document.querySelector('[role=\"tabpanel\"]')?.textContent?.includes('No scripts on this transaction.')",
    );
    const scriptsState = await cdp.evaluate<{
      tabId: string;
      labelledBy: string | null;
      panelTabIndex: string | null;
    }>(`
      (() => {
        const tab = [...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent?.trim() === 'Scripts');
        const panel = document.querySelector('[role="tabpanel"]');
        return {
          tabId: tab.id,
          labelledBy: panel.getAttribute('aria-labelledby'),
          panelTabIndex: panel.getAttribute('tabindex'),
        };
      })()
    `);
    expect(scriptsState.labelledBy).toBe(scriptsState.tabId);
    expect(scriptsState.panelTabIndex).toBe("0");

    await cdp.evaluate(
      "[...document.querySelectorAll('[role=\"tab\"]')].find((t) => t.textContent?.trim() === 'Scripts').focus()",
    );
    await cdp.pressKey("Tab");
    const focusedPanel = await cdp.evaluate<boolean>(
      "document.activeElement === document.querySelector('[role=\"tabpanel\"]')",
    );
    expect(focusedPanel).toBe(true);
  }, 60_000);

  it("finishes teardown after Chrome has already exited by signal", async () => {
    const exited = new Promise<void>((resolve) => {
      chrome.once("exit", () => resolve());
    });
    chrome.kill("SIGKILL");
    await exited;
    expect(chrome.exitCode).toBeNull();
    expect(chrome.signalCode).toBe("SIGKILL");
  }, 10_000);
});
