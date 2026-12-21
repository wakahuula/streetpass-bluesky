# StreetPass for Bluesky

![StreetPass for Bluesky: finds the Bluesky accounts behind the sites you visit](store/promo-marquee.jpg)

A Chrome and Firefox extension that collects the Bluesky accounts behind the sites you visit.
Inspired by [streetpass.social](https://streetpass.social), which does the same for Mastodon.

[Website](https://wakahuula.github.io/streetpass-bluesky/) ·
[Chrome Web Store](https://chromewebstore.google.com/detail/mmiohgjfobdkipmdkkpgikobfanblloe) ·
[Firefox Add-ons](https://addons.mozilla.org/firefox/addon/streetpass-for-bluesky/) ·
[Privacy policy](https://wakahuula.github.io/streetpass-bluesky/privacy.html)

## How it finds people

1. **The site's domain is a handle.** On every https page, the extension asks the site for
   `/.well-known/atproto-did`. If that returns a DID whose Bluesky handle is the same domain,
   the person is added as verified. The request goes to the site you are already on.
2. **A `rel="me"` link.** Links like `<a rel="me" href="https://bsky.app/profile/alice.com">`
   or `at://` links add the profile as unverified, because any page can link to any profile.
   If the profile's handle matches the page's domain, it counts as verified.
3. **DNS, opt-in.** Most custom handles are set as a DNS TXT record (`_atproto.<domain>`), not
   in the well-known file. Turning on "Look up handles in DNS" in the settings asks Cloudflare's
   DNS-over-HTTPS resolver for that record, which sends the domain of every site you visit to
   Cloudflare.

Without the DNS option the list fills slowly: only sites that serve the well-known file or
use `rel="me"` show up. People with a `*.bsky.social` handle are found only through
`rel="me"` links.

Profiles come from the public Bluesky API (`public.api.bsky.app`), and the popup loads profile
pictures from Bluesky's image server (`cdn.bsky.app`). No request sends cookies.
For each person found, the extension stores the domain of the site it found them on, never the
full page URL. Every other site you visit is remembered in session storage for 24 hours, which
the browser clears when it restarts.

The full privacy policy is at <https://wakahuula.github.io/streetpass-bluesky/privacy.html>.

## In the popup

<p>
  <img src="store/screenshot-1.jpg" width="49%" alt="Light popup with one person on the current site and three found earlier">
  <img src="store/screenshot-2.jpg" width="49%" alt="The same popup in dark colors">
</p>

- The toolbar icon turns blue while the current page shows someone, and that person is listed
  below the site's name at the top. The badge counts people found since you last opened the
  popup, and the list marks them as new.
- The switch next to the site's name excludes the site and its subdomains. The settings list
  every excluded site and can turn it back on.
- From six people on, a search field filters by name, handle or site. The rest of the list is
  grouped into today, this week and earlier.
- Removing someone can be undone for eight seconds.
- The settings hold the switches for pausing and DNS lookup, and "Clear list", which asks for a
  second click and can be undone too.

Settings, including the excluded sites, stay in local storage on this device. They are not
synced through your browser account.

## Develop

Needs Node 24 or newer.

```sh
npm install
npm run build          # writes dist/chrome and dist/firefox
npm run dev            # rebuilds the Chrome version on change
npm run site           # builds the website into dist/site
npm run screenshots    # renders the popup screenshots in site/
npm run store-assets   # renders the Chrome Web Store graphics into store/
npm run firefox        # builds and opens Firefox with the extension
npm run lint:firefox   # checks dist/firefox with Mozilla's linter
npm test
npm run check          # type check
```

Load it in Chrome: `chrome://extensions`, turn on developer mode, "Load unpacked", pick
`dist/chrome`. If Firefox hasn't granted access to all websites, the popup shows a button for it.

CI (`.github/workflows/build.yml`) runs the checks and tests on every push to `main` and every
pull request, and uploads both builds as artifacts.

To release, bump `version` in `package.json`, commit, and push a matching tag (`v0.2.0`).
`.github/workflows/release.yml` then builds both versions and attaches
`streetpass-bluesky-chrome.zip` and `streetpass-bluesky-firefox.zip` to a GitHub release.

The website in `site/` goes to GitHub Pages on every push to `main`
(`.github/workflows/pages.yml`). Its popup screenshots are files in `site/` showing made-up
people with `.example` handles. After changing the popup, run `npm run screenshots` to render
them again from the Chrome build; the first time, `npx playwright install chromium` downloads
the browser it needs.

```
site/             website for GitHub Pages
store/            Chrome Web Store graphics (npm run store-assets)
src/
  theme.css       colors, shapes and font, shared by popup and website
  background.ts   checks domains and links, keeps the list
  content.ts      reports rel="me" links on each page
  lib/            parsing, Bluesky API calls, list rules
  popup/          popup UI
scripts/          icon, avatar shape and website build
test/             node:test tests for src/lib
```

Made by [kosta.lol](https://bsky.app/profile/kosta.lol).
