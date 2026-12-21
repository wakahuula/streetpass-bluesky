// Renders the popup screenshots for the website (site/popup-light.png and
// site/popup-dark.png) from the real Chrome build, filled with made-up people.
// Run with `npm run screenshots`, which builds dist/chrome first.
// Needs Playwright's Chromium once: npx playwright install chromium

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import type { People, Person } from "../src/lib/people.ts";

const extension = resolve("dist/chrome");
const now = Date.now();

function person(name: string, handle: string, foundOn: string, verified: boolean, ago: number): Person {
  const did = `did:plc:${handle.split(".")[0]}`;
  return { did, handle, displayName: name, foundOn, verified, foundAt: now - ago, refreshedAt: now };
}

// .example handles can't belong to anyone real.
const mira = person("Mira Lindqvist", "mira.example", "mira.example", true, 60_000);
const people: People = {
  [mira.did]: mira,
  "did:plc:jonas": person("Jonas Okafor", "jonas.example", "jonas.example", true, 2 * 3_600_000),
  "did:plc:sam": person("Sam Teller", "sam.example", "journal.example", false, 30 * 3_600_000),
  "did:plc:priya": person("Priya Raman", "priya.example", "priya.example", true, 50 * 3_600_000),
};

const context = await chromium.launchPersistentContext("", {
  // The full Chromium in headless mode; Playwright's slimmer headless shell
  // can't load extensions.
  channel: "chromium",
  headless: true,
  deviceScaleFactor: 2,
  viewport: { width: 360, height: 600 },
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});

try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  // On install the background rewrites the stored list once (see withDomainsOnly).
  // Seeding before that finishes would be overwritten, so wait for it.
  await worker.evaluate(
    () =>
      new Promise<void>((done) => {
        const check = async () =>
          (await chrome.storage.local.get("people")).people ? done() : setTimeout(check, 50);
        check();
      }),
  );
  await worker.evaluate((p) => chrome.storage.local.set({ people: p, dnsLookup: false }), people);

  // Opened as a tab, the popup would see itself as the active tab. Hand it
  // Mira's site instead, and a finished lookup that found her there.
  const page = await context.newPage();
  await page.addInitScript(() => {
    chrome.tabs.query = (async () => [{ id: 1, url: "https://mira.example/" }]) as never;
  });
  await worker.evaluate(
    (did) =>
      chrome.storage.session.set({
        tabs: { 1: { url: "https://mira.example/", actors: [], dids: [did], done: true } },
      }),
    mira.did,
  );
  await page.goto(`chrome-extension://${id}/popup.html`);

  let height = 0;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.reload();
    await page.waitForSelector(".person");
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().map((a) => a.finished));
    });
    // The popup is as tall as its content, not as tall as this window.
    height = await page.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height));
    await page.setViewportSize({ width: 360, height });
    await page.screenshot({ path: `site/popup-${scheme}.png`, fullPage: true });
    console.log(`site/popup-${scheme}.png  360x${height}`);
  }

  // Keep the <img> size in the page in step, so the layout doesn't jump.
  const html = readFileSync("site/index.html", "utf8");
  const updated = html.replace(/(src="popup-light\.png"\s+width="360"\s+height=")\d+/, `$1${height}`);
  if (updated === html && !html.includes(`height="${height}"`)) {
    throw new Error("Couldn't find the screenshot <img> in site/index.html to update its height.");
  }
  writeFileSync("site/index.html", updated);
} finally {
  await context.close();
}
