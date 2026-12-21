// The list of people found so far, and the pure rules for changing it.

import { siteOf } from "./detect.ts";

export type Profile = {
  did: string;
  handle: string;
  displayName?: string;
  avatar?: string;
};

export type Person = Profile & {
  // Domain of the site the person was found on, without path or query.
  foundOn: string;
  foundAt: number;
  // True when the page's domain is the person's handle. A rel="me" link on
  // its own proves nothing, because any page can link to any profile.
  verified: boolean;
  refreshedAt: number;
};

export type People = Record<string, Person>;

export function addPerson(
  people: People,
  profile: Profile,
  foundOn: string,
  verified: boolean,
  now: number,
): { people: People; isNew: boolean } {
  const existing = people[profile.did];
  if (!existing) {
    const person: Person = { ...profile, foundOn, foundAt: now, verified, refreshedAt: now };
    return { people: { ...people, [profile.did]: person }, isNew: true };
  }

  // Found again: take the fresh profile data, and let a verified sighting
  // replace an unverified one.
  const upgrade = verified && !existing.verified;
  const person: Person = {
    ...existing,
    ...profile,
    foundOn: upgrade ? foundOn : existing.foundOn,
    verified: existing.verified || verified,
    refreshedAt: now,
  };
  return { people: { ...people, [profile.did]: person }, isNew: false };
}

// Apply refreshed profiles. A changed handle drops verification, because the
// domain it was verified against is no longer the person's handle.
export function refreshPeople(people: People, profiles: Profile[], now: number): People {
  const next = { ...people };
  for (const profile of profiles) {
    const existing = next[profile.did];
    if (!existing) continue;
    next[profile.did] = {
      ...existing,
      ...profile,
      verified: existing.verified && existing.handle === profile.handle,
      refreshedAt: now,
    };
  }
  return next;
}

export function sortedPeople(people: People): Person[] {
  return Object.values(people).sort((a, b) => b.foundAt - a.foundAt);
}

// Bluesky reports this in place of a handle that no longer resolves.
export const INVALID_HANDLE = "handle.invalid";

export function profileUrl(person: Pick<Person, "did" | "handle">): string {
  const actor = person.handle === INVALID_HANDLE ? person.did : person.handle;
  return `https://bsky.app/profile/${actor}`;
}

export function displayName(person: Pick<Person, "displayName" | "handle">): string {
  const name = person.displayName?.trim();
  if (name) return name;
  return person.handle === INVALID_HANDLE ? "Unknown name" : person.handle;
}

// The letter shown without a profile picture. Skips emoji and punctuation, and
// keeps characters outside the basic plane whole.
export function initial(name: string): string {
  return (name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();
}

// The list shows pictures at 48px, so the small version of each is enough.
export function thumbnail(avatar: string): string {
  return avatar.replace("/img/avatar/plain/", "/img/avatar_thumbnail/plain/");
}

// Badge text on the toolbar icon, which has room for about three characters.
export function badgeText(unseen: number): string {
  if (unseen <= 0) return "";
  return unseen > 99 ? "99+" : String(unseen);
}

export function peopleOnPage(people: People, dids: readonly string[]): Person[] {
  return sortedPeople(people).filter((p) => dids.includes(p.did));
}

// Groups shown in the popup, in this order. People on the current page have
// their own place there, so they are left out here.
export type Group = { title: string; people: Person[] };

export function matchesQuery(person: Person, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [person.displayName ?? "", person.handle, person.foundOn].some((v) =>
    v.toLowerCase().includes(q),
  );
}

export function groupPeople(
  people: People,
  onPage: readonly string[],
  query: string,
  now: number,
): Group[] {
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  const weekAgo = startOfToday - 6 * 24 * 60 * 60 * 1000;
  const here = new Set(onPage);

  const groups: Group[] = [
    { title: "Today", people: [] },
    { title: "This week", people: [] },
    { title: "Earlier", people: [] },
  ];
  for (const person of sortedPeople(people)) {
    if (here.has(person.did) || !matchesQuery(person, query)) continue;
    const index = person.foundAt >= startOfToday ? 0 : person.foundAt >= weekAgo ? 1 : 2;
    groups[index]!.people.push(person);
  }
  return groups.filter((g) => g.people.length > 0);
}

// Version 0.2.0 stored the full page URL in foundOn. Keeps only the domain.
export function withDomainsOnly(people: People): People {
  const next: People = {};
  for (const [did, person] of Object.entries(people)) {
    next[did] = { ...person, foundOn: siteOf(person.foundOn) ?? person.foundOn };
  }
  return next;
}
