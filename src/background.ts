import { ext } from "./lib/ext.ts";
import { getProfile, getProfiles, resolveViaDns, resolveViaWellKnown } from "./lib/bluesky.ts";
import { handleCandidate, isDid, isExcluded, isHandle, siteOf } from "./lib/detect.ts";
import {
  addPerson,
  badgeText,
  displayName,
  INVALID_HANDLE,
  peopleOnPage,
  refreshPeople,
  withDomainsOnly,
  type People,
  type Profile,
} from "./lib/people.ts";
import {
  getPeople,
  getSettings,
  getTabPeople,
  getUnseen,
  type Message,
  type Settings,
  type TabPage,
} from "./lib/store.ts";

const NAME = "StreetPass for Bluesky";
const RECHECK_MS = 24 * 60 * 60 * 1000;
// After a lookup that got no answer.
const RETRY_MS = 5 * 60 * 1000;
const REFRESH_MS = 60 * 60 * 1000;
const MAX_ACTORS_PER_PAGE = 10;
const BADGE_COLOR = "#446ccf";

// Grey by default, brand color while the tab's page shows someone.
const ICON_ACTIVE = { 16: "icons/16.png", 32: "icons/32.png", 48: "icons/48.png" };
const ICON_INACTIVE = {
  16: "icons/inactive-16.png",
  32: "icons/inactive-32.png",
  48: "icons/inactive-48.png",
};

// Every read-modify-write of storage goes through this queue, so two pages
// finishing at once can't overwrite each other's changes.
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => {});
  return next;
}

// Results of recent lookups, keyed "host:<domain>" or "actor:<handle|did>".
// `did` is the person found, or null. Kept in session storage, which the
// browser clears on restart, so the extension never writes browsing history
// to disk.
type Check = { until: number; did: string | null };

async function getChecked(): Promise<Record<string, Check>> {
  const { checked = {} } = (await ext.storage.session.get("checked")) as {
    checked?: Record<string, Check>;
  };
  return checked;
}

async function remember(key: string, did: string | null, ttl: number): Promise<void> {
  await serialized(async () => {
    const now = Date.now();
    const checked = await getChecked();
    for (const [k, c] of Object.entries(checked)) {
      if (c.until <= now) delete checked[k];
    }
    checked[key] = { until: now + ttl, did };
    await ext.storage.session.set({ checked });
  });
}

// Lookups under way. A second page asking for the same thing waits for the
// first one's answer.
const running = new Map<string, Promise<string | null>>();

function lookUp(key: string, find: () => Promise<string | null>): Promise<string | null> {
  const existing = running.get(key);
  if (existing) return existing;

  const task = (async () => {
    const cached = (await getChecked())[key];
    if (cached && Date.now() < cached.until) return cached.did;
    try {
      const did = await find();
      await remember(key, did, RECHECK_MS);
      return did;
    } catch {
      // Offline, timed out or rate limited: that says nothing about the site.
      await remember(key, null, RETRY_MS);
      return null;
    }
  })().finally(() => running.delete(key));
  running.set(key, task);
  return task;
}

async function updateBadge(unseen: number): Promise<void> {
  await ext.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
  await ext.action.setBadgeText({ text: badgeText(unseen) });
}

// Icon and tooltip of one tab, from who its page shows and who is still listed.
async function updateTab(tabId: number, dids: string[], people: People): Promise<void> {
  const here = peopleOnPage(people, dids);
  const [first] = here;
  const title = !first
    ? NAME
    : `${NAME}: ${here.length === 1 ? displayName(first) : `${here.length} people`} on this page`;
  // The tab may have closed in the meantime.
  await Promise.all([
    ext.action.setIcon({ tabId, path: first ? ICON_ACTIVE : ICON_INACTIVE }),
    ext.action.setTitle({ tabId, title }),
  ]).catch(() => {});
}

async function updateAllTabs(people: People): Promise<void> {
  const tabs = await getTabPeople();
  await Promise.all(Object.entries(tabs).map(([id, tab]) => updateTab(Number(id), tab.dids, people)));
}

async function save(profile: Profile, foundOn: string, verified: boolean): Promise<void> {
  await serialized(async () => {
    const result = addPerson(await getPeople(), profile, foundOn, verified, Date.now());
    const unseen = (await getUnseen()) + (result.isNew ? 1 : 0);
    await ext.storage.local.set({ people: result.people, unseen });
    await updateBadge(unseen);
  });
}

// Records which page the tab is on. A new page starts with nobody on it; the
// same page may report more links later.
async function startPage(tabId: number, url: string, actors: string[]): Promise<void> {
  await serialized(async () => {
    const tabs = await getTabPeople();
    const tab = tabs[tabId];
    if (tab?.url === url) {
      tab.actors = [...new Set([...tab.actors, ...actors])].slice(0, MAX_ACTORS_PER_PAGE);
      tab.done = false;
    } else {
      tabs[tabId] = { url, actors: actors.slice(0, MAX_ACTORS_PER_PAGE), dids: [], done: false };
      await updateTab(tabId, [], {});
    }
    await ext.storage.session.set({ tabs });
  });
}

// Changes the tab's entry, unless the tab has moved on to another page.
async function updatePage(tabId: number, url: string, change: (tab: TabPage) => void): Promise<void> {
  await serialized(async () => {
    const tabs = await getTabPeople();
    const tab = tabs[tabId];
    if (tab?.url !== url) return;
    change(tab);
    await ext.storage.session.set({ tabs });
    await updateTab(tabId, tab.dids, await getPeople());
  });
}

// Method 2 (and 3 when enabled): is this page's domain someone's handle?
function checkHost(host: string, dnsLookup: boolean, site: string): Promise<string | null> {
  return lookUp(`host:${host}`, async () => {
    let did: string | null = null;
    let failure: unknown;
    try {
      did = await resolveViaWellKnown(host);
    } catch (error) {
      // The file may be unreachable while the DNS record is fine.
      failure = error;
    }
    if (!did && dnsLookup) did = await resolveViaDns(host);
    if (!did && failure) throw failure;

    // The AppView only reports a handle after checking that the DID claims it
    // back, so a match here is a two-way verification.
    const profile = did ? await getProfile(did) : null;
    if (profile?.handle !== host) return null;
    await save(profile, site, true);
    return profile.did;
  });
}

// Method 1: a rel="me" link to a Bluesky profile.
function checkActor(actor: string, host: string | null, site: string): Promise<string | null> {
  return lookUp(`actor:${actor}`, async () => {
    const profile = await getProfile(actor);
    if (!profile || profile.handle === INVALID_HANDLE) return null;
    await save(profile, site, profile.handle === host);
    return profile.did;
  });
}

function isChecked(site: string | null, settings: Settings): site is string {
  return site !== null && !settings.paused && !isExcluded(site, settings.excluded);
}

async function checkPage(tabId: number, pageUrl: string, actors: string[]): Promise<void> {
  await startPage(tabId, pageUrl, actors);
  try {
    const settings = await getSettings();
    // Only the domain is stored with a person, never the full page URL.
    const site = siteOf(pageUrl);
    if (!isChecked(site, settings)) return;

    const host = handleCandidate(pageUrl);
    const lookups = actors
      .slice(0, MAX_ACTORS_PER_PAGE)
      .map((actor) => checkActor(actor, host, site));
    if (host) lookups.push(checkHost(host, settings.dnsLookup, site));

    await Promise.all(
      lookups.map(async (lookup) => {
        const did = await lookup;
        if (!did) return;
        await updatePage(tabId, pageUrl, (tab) => {
          if (!tab.dids.includes(did)) tab.dids.push(did);
        });
      }),
    );
  } finally {
    await updatePage(tabId, pageUrl, (tab) => {
      tab.done = true;
    });
  }
}

async function onPage(tabId: number, pageUrl: string, actors: unknown[]): Promise<void> {
  const valid = actors.filter((a): a is string => typeof a === "string" && (isDid(a) || isHandle(a)));
  await checkPage(tabId, pageUrl, [...new Set(valid)]);
}

// The popup asks for this after a site or a lookup method was turned on, so the
// open page doesn't need a reload.
async function onRecheck(tabId: number): Promise<void> {
  const tab = (await getTabPeople())[tabId];
  if (tab) await checkPage(tabId, tab.url, tab.actors);
}

async function onOpened(): Promise<void> {
  await serialized(async () => {
    await ext.storage.local.set({ unseen: 0 });
    await updateBadge(0);
  });

  const now = Date.now();
  const stale = Object.values(await getPeople())
    .filter((p) => now - p.refreshedAt >= REFRESH_MS)
    .map((p) => p.did);
  if (stale.length === 0) return;

  const profiles = await getProfiles(stale);
  await serialized(async () => {
    const people = refreshPeople(await getPeople(), profiles, Date.now());
    await ext.storage.local.set({ people });
  });
}

async function onRemove(did: string): Promise<void> {
  await serialized(async () => {
    const people: People = { ...(await getPeople()) };
    delete people[did];
    await ext.storage.local.set({ people });
    await updateAllTabs(people);
  });
}

// Starts over: the list, the badge and the lookup cache, so people turn up
// again on the next visit.
async function onClear(): Promise<void> {
  await serialized(async () => {
    await ext.storage.local.set({ people: {}, unseen: 0 });
    await ext.storage.session.remove("checked");
    await updateBadge(0);
    await updateAllTabs({});
  });
}

// Anyone found again since the removal keeps the newer entry.
async function onRestore(removed: People): Promise<void> {
  await serialized(async () => {
    const people = { ...removed, ...(await getPeople()) };
    await ext.storage.local.set({ people });
    await updateAllTabs(people);
  });
}

// Pausing or excluding a site takes effect on open tabs right away.
async function onSettingsChanged(): Promise<void> {
  const settings = await getSettings();
  await serialized(async () => {
    const tabs = await getTabPeople();
    for (const [id, tab] of Object.entries(tabs)) {
      if (isChecked(siteOf(tab.url), settings)) continue;
      tab.dids = [];
      await updateTab(Number(id), [], {});
    }
    await ext.storage.session.set({ tabs });
  });
}

ext.runtime.onMessage.addListener((message: Message, sender) => {
  // Only accept messages from this extension's own pages and content scripts.
  if (sender.id !== ext.runtime.id) return;

  // Content scripts report web pages; only the popup may change the list.
  const fromPopup = sender.url?.startsWith(ext.runtime.getURL("")) ?? false;
  const tabId = sender.tab?.id;

  let task: Promise<void> | undefined;
  if (message.type === "page" && !fromPopup && sender.url && tabId !== undefined) {
    task = onPage(tabId, sender.url, Array.isArray(message.actors) ? message.actors : []);
  } else if (message.type === "opened" && fromPopup) {
    task = onOpened();
  } else if (message.type === "remove" && fromPopup && typeof message.did === "string") {
    task = onRemove(message.did);
  } else if (message.type === "clear" && fromPopup) {
    task = onClear();
  } else if (message.type === "restore" && fromPopup) {
    task = onRestore(message.people);
  } else if (message.type === "recheck" && fromPopup) {
    task = onRecheck(message.tabId);
  }
  task?.catch((error: unknown) => console.error(error));
});

ext.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.paused || changes.excluded)) {
    onSettingsChanged().catch(console.error);
  }
});

ext.tabs.onRemoved.addListener((tabId) => {
  serialized(async () => {
    const tabs = await getTabPeople();
    delete tabs[tabId];
    await ext.storage.session.set({ tabs });
  }).catch(console.error);
});

// Version 0.2.0 stored the full page URL in foundOn. Keep only the domain.
ext.runtime.onInstalled.addListener(() => {
  serialized(async () => {
    await ext.storage.local.set({ people: withDomainsOnly(await getPeople()) });
  }).catch(console.error);
});

ext.runtime.onStartup.addListener(() => {
  getUnseen().then(updateBadge, console.error);
});
