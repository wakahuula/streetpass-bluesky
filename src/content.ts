// Runs on every page. Reports rel="me" links to Bluesky profiles, and tells
// the background which page it is on, so it can check the domain as a handle.

import { ext } from "./lib/ext.ts";
import { actorFromHref } from "./lib/detect.ts";
import type { Message } from "./lib/store.ts";

let reportedUrl = "";
const reportedActors = new Set<string>();

function report(): void {
  // A new URL (also inside a single-page app) is a new page: report every
  // link again, so the background knows who is on it.
  const urlChanged = location.href !== reportedUrl;
  if (urlChanged) {
    reportedUrl = location.href;
    reportedActors.clear();
  }

  const actors: string[] = [];
  for (const el of document.querySelectorAll<HTMLAnchorElement | HTMLLinkElement>(
    'a[rel~="me" i][href], link[rel~="me" i][href]',
  )) {
    // .href is absolute; at:// links keep their raw form.
    const href = el.getAttribute("href")?.startsWith("at://") ? el.getAttribute("href")! : el.href;
    const actor = actorFromHref(href);
    if (actor && !reportedActors.has(actor)) actors.push(actor);
  }

  if (!urlChanged && actors.length === 0) return;

  for (const actor of actors) reportedActors.add(actor);

  const message: Message = { type: "page", actors };
  ext.runtime.sendMessage(message).catch(() => {
    // The extension was reloaded or updated while this page stayed open.
  });
}

let timer: ReturnType<typeof setTimeout> | undefined;
new MutationObserver(() => {
  // Don't restart a running timer: on a page that never stops changing, the
  // report would never be sent.
  timer ??= setTimeout(() => {
    timer = undefined;
    report();
  }, 500);
}).observe(document.documentElement, {
  subtree: true,
  childList: true,
  attributeFilter: ["rel", "href"],
});

// Going back can bring a page out of the browser's cache without running this
// script again. The background has to hear that the tab shows it now.
addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  reportedUrl = "";
  report();
});

report();
