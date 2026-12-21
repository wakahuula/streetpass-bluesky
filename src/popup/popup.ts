import { ext } from "../lib/ext.ts";
import { isExcluded, siteOf } from "../lib/detect.ts";
import {
  displayName,
  groupPeople,
  initial,
  INVALID_HANDLE,
  peopleOnPage,
  profileUrl,
  sortedPeople,
  thumbnail,
  type People,
  type Person,
} from "../lib/people.ts";
import {
  getPeople,
  getSettings,
  getTabPeople,
  getUnseen,
  setSettings,
  type Message,
  type Settings,
  type TabPage,
  type TabPeople,
} from "../lib/store.ts";

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;

const home = $<HTMLDivElement>("#home");
const settingsView = $<HTMLDivElement>("#settings");
const openSettings = $<HTMLButtonElement>("#open-settings");
const closeSettings = $<HTMLButtonElement>("#close-settings");
const access = $<HTMLElement>("#access");
const grant = $<HTMLButtonElement>("#grant");
const here = $<HTMLElement>("#here");
const siteName = $<HTMLHeadingElement>("#site-name");
const siteStatus = $<HTMLParagraphElement>("#site-status");
const siteSwitch = $<HTMLInputElement>("#site");
const pageAction = $<HTMLButtonElement>("#page-action");
const hereList = $<HTMLUListElement>("#here-list");
const searchField = $<HTMLDivElement>("#search-field");
const search = $<HTMLInputElement>("#search");
const clearSearch = $<HTMLButtonElement>("#clear-search");
const groupsEl = $<HTMLElement>("#groups");
const empty = $<HTMLElement>("#empty");
const openDns = $<HTMLButtonElement>("#open-dns");
const noMatch = $<HTMLParagraphElement>("#no-match");
const active = $<HTMLInputElement>("#active");
const dnsLookup = $<HTMLInputElement>("#dns-lookup");
const excludedList = $<HTMLUListElement>("#excluded");
const excludedSection = $<HTMLElement>("#excluded-section");
const totalEl = $<HTMLSpanElement>("#total");
const clear = $<HTMLButtonElement>("#clear");
const snackbar = $<HTMLDivElement>("#snackbar");
const snackbarText = $<HTMLSpanElement>("#snackbar-text");
const undo = $<HTMLButtonElement>("#undo");
const groupTemplate = $<HTMLTemplateElement>("#group-template");
const personTemplate = $<HTMLTemplateElement>("#person-template");
const excludedTemplate = $<HTMLTemplateElement>("#excluded-template");

const ALL_SITES = { origins: ["<all_urls>"] };
// Below this, the whole list fits on screen and a search field is in the way.
const SEARCH_FROM = 6;
const SNACKBAR_MS = 8000;
// Browsers never run extensions on their own stores.
const OFF_LIMITS = new Set(["chromewebstore.google.com", "addons.mozilla.org"]);

const state: {
  people: People;
  tabs: TabPeople;
  settings: Settings;
  tabId: number | undefined;
  tabUrl: string;
  // People found from this time on are marked as new.
  newSince: number;
} = {
  people: {},
  tabs: {},
  settings: { dnsLookup: false, paused: false, excluded: [] },
  tabId: undefined,
  tabUrl: "",
  newSince: Date.now(),
};

function send(message: Message): void {
  ext.runtime.sendMessage(message).catch((error: unknown) => console.error(error));
}

function plural(n: number): string {
  return n === 1 ? "1 person" : `${n} people`;
}

function currentSite(): string | null {
  const site = siteOf(state.tabUrl);
  return site !== null && !OFF_LIMITS.has(site) ? site : null;
}

// What the background knows about the open page. Undefined if the content
// script never reported it, for example because the tab is older than the
// extension.
function currentPage(): TabPage | undefined {
  const page = state.tabId === undefined ? undefined : state.tabs[state.tabId];
  const withoutHash = (url: string) => url.split("#")[0];
  return page && withoutHash(page.url) === withoutHash(state.tabUrl) ? page : undefined;
}

function looksOn(site: string | null, settings: Settings): boolean {
  return site !== null && !settings.paused && !isExcluded(site, settings.excluded);
}

// People

function createPerson(person: Person, isNew: boolean): HTMLLIElement {
  const item = personTemplate.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
  const name = displayName(person);

  const link = item.querySelector<HTMLAnchorElement>(".person-link")!;
  link.href = profileUrl(person);
  const foundAt = new Date(person.foundAt).toLocaleDateString("en", { dateStyle: "medium" });
  link.title = `Found on ${person.foundOn}, ${foundAt}`;

  item.querySelector(".name")!.textContent = name;
  item.querySelector<HTMLElement>(".new")!.hidden = !isNew;
  item.querySelector(".handle")!.textContent =
    person.handle === INVALID_HANDLE ? "Invalid handle" : `@${person.handle}`;

  const avatar = item.querySelector<HTMLSpanElement>(".avatar")!;
  avatar.textContent = initial(name);
  if (person.avatar) {
    // Covers the initial once loaded; if it fails, the initial stays.
    const img = new Image();
    img.alt = "";
    img.addEventListener("load", () => avatar.replaceChildren(img), { once: true });
    img.src = thumbnail(person.avatar);
  }

  // Verified people need no source line: their handle is the site.
  if (!person.verified) {
    const source = item.querySelector<HTMLSpanElement>(".source")!;
    source.hidden = false;
    source.textContent = `Unverified, from ${person.foundOn}`;
    link.title += ". Any page can link to any profile, so this may not be the site's owner.";
  }

  const remove = item.querySelector<HTMLButtonElement>(".icon-button")!;
  remove.setAttribute("aria-label", `Remove ${name}`);
  remove.title = "Remove";
  remove.addEventListener("click", () => {
    const next = item.nextElementSibling ?? item.previousElementSibling;
    focusAfterRemoval = next?.querySelector<HTMLButtonElement>(".icon-button") ?? openSettings;
    send({ type: "remove", did: person.did });
    showUndo(`Removed ${name}`, { [person.did]: person });
  });

  return item;
}

let focusAfterRemoval: HTMLElement | undefined;

// Rows are kept while their content stays the same, so pictures don't flicker
// and the focus stays where it is when the list changes.
let rows = new Map<string, HTMLLIElement>();

// Leaves the element alone if nothing changed: inserting a node again restarts
// its animation.
function setChildren(parent: Element, children: Element[]): void {
  const same =
    parent.children.length === children.length && children.every((c, i) => c === parent.children[i]);
  if (!same) parent.replaceChildren(...children);
}

function renderPeople(): void {
  const focused = document.activeElement as HTMLElement | null;
  const kept = new Map<string, HTMLLIElement>();
  const row = (person: Person): HTMLLIElement => {
    const isNew = person.foundAt >= state.newSince;
    const key = JSON.stringify([person, isNew]);
    const item = rows.get(key) ?? createPerson(person, isNew);
    kept.set(key, item);
    return item;
  };

  const total = Object.keys(state.people).length;
  const query = search.value.trim();
  // A search covers everyone, so the current page steps aside for the results.
  const onPage = query ? [] : (currentPage()?.dids ?? []);
  const groups = groupPeople(state.people, onPage, query, Date.now());

  setChildren(hereList, peopleOnPage(state.people, onPage).map(row));
  groupsEl.replaceChildren(
    ...groups.map((group) => {
      const section = groupTemplate.content.firstElementChild!.cloneNode(true) as HTMLElement;
      section.querySelector("h2")!.textContent = group.title;
      section.querySelector("ul")!.append(...group.people.map(row));
      return section;
    }),
  );
  rows = kept;

  empty.hidden = total > 0;
  noMatch.hidden = !query || groups.length > 0;
  noMatch.textContent = noMatch.hidden ? "" : `Nobody matches "${query}".`;
  searchField.hidden = total < SEARCH_FROM && !query;
  search.placeholder = `Search ${plural(total)}`;
  clearSearch.hidden = !search.value;

  totalEl.textContent = total === 0 ? "Nobody yet" : plural(total);
  clear.disabled = total === 0;
  resetClear();

  if (focusAfterRemoval) {
    focusAfterRemoval.focus();
    focusAfterRemoval = undefined;
  } else if (focused?.isConnected && focused !== document.activeElement) {
    focused.focus({ preventScroll: true });
  }
}

// The current site

function renderSite(): void {
  const { settings } = state;
  const site = currentSite();
  const page = currentPage();
  const found = peopleOnPage(state.people, page?.dids ?? []).length;
  const excluded = site !== null && isExcluded(site, settings.excluded);

  here.hidden = !access.hidden || search.value.trim() !== "";
  siteName.textContent = site ?? "This page can't be checked";
  siteName.title = site ?? "";

  // Said aloud only: the switch or the list below already shows it.
  let silent = false;
  let status = "";
  let action = "";
  if (settings.paused) {
    status = "Paused";
    action = "Resume";
  } else if (excluded) {
    status = "Turned off";
    silent = true;
  } else if (site !== null && !page) {
    status = "Not checked yet";
    action = "Reload";
  } else if (found > 0) {
    status = `${plural(found)} found`;
    silent = true;
  } else if (page) {
    status = page.done ? "Nobody found" : "Looking…";
  }
  siteStatus.classList.toggle("sr-only", silent);
  // Setting the same text again would make screen readers repeat it.
  if (siteStatus.textContent !== status) siteStatus.textContent = status;

  pageAction.hidden = action === "";
  pageAction.textContent = action;
  pageAction.disabled = false;
  siteSwitch.hidden = site === null || action !== "";
  siteSwitch.checked = !excluded;
  siteSwitch.setAttribute("aria-label", `Look for people on ${site}`);
}

pageAction.addEventListener("click", () => {
  if (state.settings.paused) {
    setSettings({ paused: false }).catch(console.error);
  } else if (state.tabId !== undefined) {
    pageAction.disabled = true;
    ext.tabs.reload(state.tabId).catch(console.error);
  }
});

function turnOn(site: string): void {
  // Also lifts a parent domain's exclusion, so the switch always matches what
  // the background does.
  const excluded = state.settings.excluded.filter((e) => !isExcluded(site, [e]));
  setSettings({ excluded }).catch(console.error);
}

siteSwitch.addEventListener("change", () => {
  const site = currentSite();
  if (site === null) return;
  if (siteSwitch.checked) turnOn(site);
  else setSettings({ excluded: [...state.settings.excluded, site] }).catch(console.error);
});

// Settings

function showSettings(open: boolean, focus: HTMLElement): void {
  home.hidden = open;
  settingsView.hidden = !open;
  document.body.classList.add("switched");
  scrollTo(0, 0);
  focus.focus();
}

openSettings.addEventListener("click", () => showSettings(true, closeSettings));
openDns.addEventListener("click", () => showSettings(true, dnsLookup));
closeSettings.addEventListener("click", () => showSettings(false, openSettings));

function renderSettings(): void {
  const { settings } = state;
  active.checked = !settings.paused;
  dnsLookup.checked = settings.dnsLookup;
  openDns.hidden = settings.dnsLookup;

  excludedSection.hidden = settings.excluded.length === 0;
  excludedList.replaceChildren(
    ...settings.excluded.toSorted().map((site) => {
      const item = excludedTemplate.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
      const label = item.querySelector<HTMLSpanElement>(".row-label")!;
      label.textContent = site;
      label.title = site;
      const button = item.querySelector("button")!;
      button.setAttribute("aria-label", `Turn on ${site}`);
      button.addEventListener("click", () => {
        turnOn(site);
        closeSettings.focus();
      });
      return item;
    }),
  );
}

active.addEventListener("change", () => {
  setSettings({ paused: !active.checked }).catch(console.error);
});

// Firefox has its own consent prompt for sending browsing activity (see
// data_collection_permissions in build.ts). Other browsers don't know it.
const asksForDataConsent = "browser_specific_settings" in ext.runtime.getManifest();
const BROWSING_ACTIVITY = {
  data_collection: ["browsingActivity"],
} as unknown as chrome.permissions.Permissions;

dnsLookup.addEventListener("change", () => {
  const on = dnsLookup.checked;
  // Firefox only shows the prompt when request() runs directly in the handler.
  const consent =
    on && asksForDataConsent ? ext.permissions.request(BROWSING_ACTIVITY) : Promise.resolve(true);
  consent
    .then(async (granted) => {
      if (!granted) {
        dnsLookup.checked = false;
        return;
      }
      // Sites checked while DNS lookup was off get checked again.
      if (on) await ext.storage.session.remove("checked");
      await setSettings({ dnsLookup: on });
    })
    .catch((error: unknown) => {
      dnsLookup.checked = !on;
      console.error(error);
    });
});

// Clearing asks once inline instead of opening a dialog.
let clearTimer: ReturnType<typeof setTimeout> | undefined;

function resetClear(): void {
  clearTimeout(clearTimer);
  clear.classList.remove("confirm");
  clear.textContent = "Clear list";
}

clear.addEventListener("click", () => {
  if (clear.classList.contains("confirm")) {
    resetClear();
    closeSettings.focus();
    send({ type: "clear" });
    showUndo("List cleared", state.people);
    return;
  }
  clear.classList.add("confirm");
  clear.textContent = `Clear ${plural(Object.keys(state.people).length)}?`;
  clearTimer = setTimeout(resetClear, 4000);
});
clear.addEventListener("blur", resetClear);

// Snackbar

let removed: People = {};
let snackbarTimer: ReturnType<typeof setTimeout> | undefined;

function startSnackbarTimer(): void {
  clearTimeout(snackbarTimer);
  snackbarTimer = setTimeout(() => (snackbar.hidden = true), SNACKBAR_MS);
}

function showUndo(text: string, people: People): void {
  removed = people;
  snackbar.hidden = false;
  snackbarText.textContent = text;
  startSnackbarTimer();
}

undo.addEventListener("click", () => {
  send({ type: "restore", people: removed });
  snackbar.hidden = true;
  (home.hidden ? closeSettings : openSettings).focus();
});
// Stays while someone is about to use it.
for (const event of ["pointerenter", "focusin"]) {
  snackbar.addEventListener(event, () => clearTimeout(snackbarTimer));
}
for (const event of ["pointerleave", "focusout"]) {
  snackbar.addEventListener(event, startSnackbarTimer);
}

// Search

function onSearch(): void {
  renderSite();
  renderPeople();
}

search.addEventListener("input", onSearch);
clearSearch.addEventListener("click", () => {
  search.value = "";
  onSearch();
  search.focus();
});

// Access to websites, which Firefox lets people withhold

grant.addEventListener("click", () => {
  // Firefox only shows the prompt when request() runs directly in the click handler.
  ext.permissions
    .request(ALL_SITES)
    .then(async () => {
      await readTab();
      await renderAccess();
    })
    .catch(console.error);
});

async function renderAccess(): Promise<void> {
  access.hidden = await ext.permissions.contains(ALL_SITES);
  renderSite();
}

// Updates while the popup is open

async function onSettings(): Promise<void> {
  const before = state.settings;
  state.settings = await getSettings();
  renderSettings();
  renderSite();

  const site = currentSite();
  const turnedOn = !looksOn(site, before) && looksOn(site, state.settings);
  const dnsTurnedOn = !before.dnsLookup && state.settings.dnsLookup;
  if ((turnedOn || dnsTurnedOn) && state.tabId !== undefined) {
    send({ type: "recheck", tabId: state.tabId });
  }
}

ext.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.people) {
    state.people = (changes.people.newValue as People | undefined) ?? {};
    renderSite();
    renderPeople();
  }
  if (area === "session" && changes.tabs) {
    state.tabs = (changes.tabs.newValue as TabPeople | undefined) ?? {};
    renderSite();
    renderPeople();
  }
  if (area === "local" && (changes.dnsLookup || changes.paused || changes.excluded)) {
    onSettings().catch(console.error);
  }
  // Someone found while the popup is open has been seen already.
  if (area === "local" && Number(changes.unseen?.newValue) > 0) send({ type: "opened" });
});

ext.tabs.onUpdated.addListener((tabId, changes) => {
  if (tabId !== state.tabId || !changes.url) return;
  state.tabUrl = changes.url;
  renderSite();
  renderPeople();
});

async function readTab(): Promise<void> {
  // The extension has host access to all sites, so the active tab's URL is
  // readable without the "tabs" permission.
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  state.tabId = tab?.id;
  state.tabUrl = tab?.url ?? "";
}

async function init(): Promise<void> {
  $("#version").textContent = `Version ${ext.runtime.getManifest().version}`;

  let unseen: number;
  [state.people, state.tabs, state.settings, unseen] = await Promise.all([
    getPeople(),
    getTabPeople(),
    getSettings(),
    getUnseen(),
    readTab(),
  ]);
  // The badge counted the people found last.
  state.newSince = sortedPeople(state.people)[unseen - 1]?.foundAt ?? Date.now();

  await renderAccess();
  renderPeople();
  renderSettings();
  // Turn transitions on only after the saved state has been painted.
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add("ready")));
  send({ type: "opened" });
}

init().catch(console.error);
