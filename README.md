# FlareStream

A private, multi-user Stremio / Nuvio addon that runs as a single Cloudflare Worker.

You (the owner) manage everything in an admin web UI behind Cloudflare Access. Each person you
share with gets their own addon with its own filters and debrid account, installed from a
personal link. Streams come from the torrent sources you configure (Torznab feeds such as
Jackett or BitMagnet, other addons, your debrid library and more), titles from TMDB / TVDB /
IMDb, and playback from TorBox or Real-Debrid.

- One Worker: admin UI (React SPA) + admin API (`/api/*`) + addons (`/u/<token>/…`).
- Storage: D1 (accounts, addons, templates, usage events) and KV (caches). Both are created on
  the first deploy.
- Debrid API keys are encrypted at rest (AES-GCM with `ENCRYPTION_KEY`).

## Requirements

- [mise](https://mise.jdx.dev). It installs the pinned Node, pnpm, Vite+ (`vp`) and the
  Cloudflare CLI (`cf`). Don't use globally installed copies.
- A Cloudflare account (the Workers free plan is enough to start).
- A TMDB API key and a TorBox or Real-Debrid account.
- Optional: a TVDB API key (better anime / absolute episode numbering).

## Quick start (local)

```sh
mise install
mise run install          # pnpm install --frozen-lockfile
```

Create `.dev.vars` in the project root (git-ignored) with every secret that
`cloudflare.config.ts` declares:

```sh
# Leave both empty locally: the admin UI is then open on localhost only.
ACCESS_TEAM_DOMAIN=
ACCESS_AUD=
# base64 of 32 random bytes:
#   mise exec -- node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
ENCRYPTION_KEY=
TMDB_API_KEY=
# Optional. Empty TVDB_PIN when your key has no subscriber PIN.
TVDB_API_KEY=
TVDB_PIN=
# Optional token for source imports that read GitHub; empty otherwise.
GITHUB_TOKEN=
# Optional catalog/metadata keys; empty otherwise.
MAL_CLIENT_ID=
FANART_API_KEY=
MDBLIST_API_KEY=
```

Then create the local database and start the dev server:

```sh
mise run db-migrate-local
mise run dev
```

Open the URL `cf dev` prints. Local state (D1, KV) lives in `.cloudflare/state`.

## Deploy

1. Log in: `mise exec -- cf auth login`.
2. **Use a custom domain** (recommended). The Worker caches results with the Cache API, and
   the Cache API does nothing on `*.workers.dev`. The hostname, on a zone in the same account,
   is read from `FLARESTREAM_DOMAIN` so it stays out of the repository. Put it in a git-ignored
   `mise.local.toml` (mise loads it for every `mise exec` / `mise run`):

   ```toml
   [env]
   FLARESTREAM_DOMAIN = "stream.example.com"
   ```

   Comma-separate several hostnames. Without it the Worker is only on its `*.workers.dev` address.

3. Put the production secrets in a git-ignored file such as `.dev.vars.production`. Use the
   same keys as above, with the real Access values from the next section. Then deploy:

   ```sh
   mise exec -- pnpm exec cf deploy --secrets-file .dev.vars.production
   ```

   The first deploy creates the D1 database (`flarestream`) and the KV namespace. To change one
   secret later, use `cf workers secrets update`, or redeploy with the file.

4. Apply the migrations to the deployed database. Run this after the first deploy and whenever
   `migrations/` changes:

   ```sh
   mise run db-migrate
   ```

   This looks up the database by name. Add `-- --id <uuid>` to skip the lookup.

A daily cron (03:17 UTC) deletes usage events older than 180 days (`EVENT_RETENTION_DAYS` in
`src/worker/scheduled.ts`) and learned hashes not seen for 180 days. A second cron, every 15
minutes, runs background imports for source kinds that need one, and only while such a source
is enabled. With no such source it only reads the source list.

## Cloudflare Access

The admin UI and `/api/*` must be private. The addon URLs (`/u/*`) must stay public, because
Stremio and Nuvio can't sign in. In Cloudflare One (Zero Trust), go to **Access → Applications**
and create two self-hosted applications:

1. **FlareStream admin**
   - Domain: your hostname (e.g. `stream.example.com`), no path.
   - Policy: action **Allow**, include your own email(s).
2. **FlareStream addons**
   - Domain: the same hostname, path `u/*`.
   - Policy: action **Bypass**, include **Everyone**.

The more specific path wins, so `/u/*` skips Access and everything else needs a login.

Then fill in two secrets:

- `ACCESS_TEAM_DOMAIN`: your team domain, e.g. `myteam.cloudflareaccess.com` (shown under
  Settings).
- `ACCESS_AUD`: the **Application Audience (AUD) tag** of the admin application.

The Worker checks the Access JWT itself on every `/api/*` request, so a misconfigured policy
fails closed.

**Why the token is the secret.** Each addon lives at `/u/<token>/`, where the token is 32
random bytes (43 characters). Anyone who has the link can use that addon, and nothing else
protects it. Share it like a password. If one leaks, open the addon's **Settings → Replace
install link**: the old link stops working at once, and the person installs again from the new
one.

## Sources

Every search asks all enabled torrent sources at once, through one pool of at most five
connections. Each source has its own timeout inside the overall budget. A slow or failing
source is reported as a warning and never fails the search. Manage sources under
`/api/sources`. Their API keys and addon URLs are encrypted at rest and never returned; you
only see a hint.

- **Learned hashes** (built in, always on): releases this instance matched in earlier
  searches, cache checks and plays, stored in D1 by IMDb/TMDB/TVDB/Kitsu id. It answers
  first and fast. Rows not seen for 180 days are deleted by the daily cron.
- **Torznab**: any Torznab feed, such as a self-hosted Jackett indexer (or Jackett's
  all-indexers feed) or BitMagnet. Id searches are used when the feed's capabilities list
  them, with text searches as well. The Worker must reach the feed over the internet: Workers
  can't fetch bare IP addresses and custom ports are not reliably reachable, so publish it on
  a hostname over HTTPS, for example with a Cloudflare Tunnel. A `.torrent` is only downloaded
  when a result has no info hash, because each download counts against your indexers' limits.
- **Stremio addon**: the torrent streams of another Stremio addon (its manifest URL is the
  secret). Streams without an info hash are ignored. **Public addons may rate-limit or block
  Cloudflare IP addresses**, so expect some to fail from a Worker.
- **Debrid library** (built in, always on): what is already in the playing addon's own
  TorBox or Real-Debrid account, matched by title (one listing request per account, cached
  for two minutes). Any result whose hash is in the account is listed first, counts as
  cached (⚡) and says "📚 In your library" in its description.
- **Zilean**: your own Zilean instance (its URL, plus an API key if it has one).
- **TorBox search**: TorBox's search API. It uses the addon's TorBox key, so it needs a paid
  TorBox plan. Give the source its own TorBox key if some addons use Real-Debrid.
- **YTS**: films only, looked up by IMDb id through YTS's JSON API.
- **EZTV**: TV only, the requested episode and its season packs, looked up by IMDb id
  through EZTV's JSON API.
- **Knaben**: films and TV by title (with the year, or the season), through Knaben's JSON API,
  an index of public trackers (The Pirate Bay, 1337x, YTS, RuTracker, Nyaa and more). Anime
  (Kitsu requests, or shows in the anime id index) is also searched in its Anime category, by episode number under
  both the title and the romanised title, which reaches Nyaa's releases. It allows one request
  every two seconds, so answers are cached for hours.
- **Torrents-CSV**: films and TV by title (with the year, or the episode and its season),
  through the JSON search of Torrents-CSV, an open database of seeded public torrents.
- **Rutor**: Russian films and TV (mostly Russian audio, usually with English titles too),
  searched by the Russian title (from TMDB's translations) and the English title.
- **Comando**: Brazilian Portuguese dubbed films and TV through its WordPress API; only
  magnets named for the requested title and year (or season) are kept, using the Portuguese
  title from TMDB or the IMDb link on the site's own post. Its domain changes often: point the
  source's URL at the current one.
- **AnimeTosho** (anime): its JSON feed, an index of Nyaa, nekoBT and TokyoTosho releases
  tagged with AniDB ids. Looked up by AniDB id (Kitsu requests, or shows in the anime id
  index) and the episode number, else by title; only releases that can hold the episode are
  kept. The original site stopped updating in 2026; the default feed is its successor at
  `feed.animetosho.net`.
- **nekoBT** (anime): its JSON search by title, then the show it recognises, read by season
  and episode.
- **TokyoTosho** (anime): its RSS search (anime and batch categories) by title and episode
  number. It reports no seeders.
- **Shared torrent database**: a public server (its URL is required) that collects torrent
  hashes seen by other addon instances, looked up by IMDb id; a show's whole list is fetched
  once and cached for 15 minutes. A third-party service that may change or disappear.
- Knaben, Torrents-CSV, Rutor, Comando, AnimeTosho, nekoBT, TokyoTosho and the shared torrent
  database are not retried: when one answers HTTP 429 or 403, it is paused for its
  Retry-After (one to fifteen minutes) and reported as failing until then.
- **DMM hash lists**: see below.

YTS, EZTV, Knaben, Torrents-CSV, Rutor, Comando, AnimeTosho, nekoBT and TokyoTosho are public
sites that need no account. Each source's base URL can point at a mirror. **They may block
datacenter IP addresses, including Cloudflare's**, so expect them to fail from a Worker at
times.

Results are merged by info hash (also read from magnet links), keeping the most seeders, a
known size and the most informative title. Releases with the same title and exact size under
different hashes are collapsed into one, keeping the copy already in the debrid account,
else the cached, else the best-seeded one. Stream descriptions list the sources that found
each release (📡), and the admin preview shows a count per source. An addon or template
can limit which sources it uses (`filters.sources`); learned hashes and the debrid library
are always included.

Whatever an addon's sort order, what its debrid account can play now comes first: torrents
already in the TorBox / Real-Debrid account (known from the built-in Debrid library's
listing), then cached ones, then the rest. The addon's sort orders each of those groups.

Each stream's name starts with the debrid service and what it can do with the release:
`[TB⚡]` / `[RD⚡]` cached (or already in the account), `[TB⬇️]` / `[RD⬇️]` not cached
(playing it starts a download), `[TB❓]` / `[RD❓]` cache status unknown (Real-Debrid can't
tell before playing). Then the addon's name and the quality, e.g. `[TB⚡] FlareStream` over
`2160p DV`. Status and error rows keep their own labels.

### Stream text styles

Each addon or template picks how its streams read ("Stream text" in the filter editor, with
a live preview): **Default** (the layout above), **Compact**, **TV-safe** (plain text, no
emoji, for TVs and players that show emoji badly), **Detailed**, or **Custom** templates for
the name and the description. Templates use placeholders for every stream fact (`{tag}`,
`{service}`, `{cache}`, `{resolution}`, `{hdr}`, `{source}`, `{codec}`, `{visual}`,
`{audio}`, `{channels}`, `{languages}`, `{subs}`, `{size}`, `{bitrate}`, `{seeders}`,
`{group}`, `{indexer}`, `{sources}`, `{pack}`, `{library}`, `{file}`, `{release}`, ...),
`{?field}...{/field}` / `{!field}...{/field}` for parts shown only when a field has text (or
is empty), and `{join:" • "}{a}{|}{b}{/join}` for lists that skip empty parts. Templates are
plain text (no `<` or `>`), checked when saved, and their output is capped in length. The
style is applied when streams are served, so changing it never starts a new search.

### Debrid Media Manager hash lists

The Worker imports Debrid Media Manager's shared hash lists into D1 and searches them by
title. The lists come from a public GitHub repository
([debridmediamanager/hashlists](https://github.com/debridmediamanager/hashlists)) that has no
licence file. Decide for yourself whether you're comfortable using them.

- **Needs the Workers paid plan.** The data takes roughly 0.5–1 GB of D1 storage and can grow
  to about 5 GB. The free plan's D1 limit is 500 MB, and its CPU limit is too small for
  imports.
- **Import job.** The 15-minute cron runs it, but only while a DMM source is enabled. Each run
  does bounded work (about 3 s of CPU) and continues where the last one stopped. Each run logs
  a `dmm:` line with the lists read and the lists still pending.
- **Initial catch-up.** The first full import takes about 2 days. After that, the import checks
  for new commits every 6 hours and reads only new or changed lists.
- **`GITHUB_TOKEN` (optional secret).** The import asks GitHub's API for the latest lists. Set
  a token (no scopes needed, public data only) to avoid GitHub's unauthenticated rate limit,
  which Workers share with other users.

## Metadata

- `TMDB_API_KEY`: a TMDB v3 API key or a v4 read access token.
- `TVDB_API_KEY` (+ `TVDB_PIN` if your key has one): optional; improves series and anime
  episode mapping.
- IMDb needs no key. Cinemeta and IMDb suggestions are used as keyless fallbacks.
- `MAL_CLIENT_ID`, `FANART_API_KEY`, `MDBLIST_API_KEY`: optional (empty string when unused).
  They improve the anime rows, artwork, and list slots / ratings. A catalog that needs a missing
  key is empty; it stays in the manifest, so adding the key later needs no reinstall.

## Anime

- Addons accept Kitsu ids (`kitsu:<id>` and `kitsu:<id>:<episode>`, the type `anime`) from
  anime catalogs. The Worker maps them to IMDb / TVDB / TMDB ids and TVDB season/episode
  numbering with Kitsu's public API and the
  [Anime-IDs](https://github.com/Kometa-Team/Anime-IDs) dataset (MIT licence). The dataset
  (~2 MB) is downloaded on first use, kept in KV and refreshed weekly. Absolute episode numbers
  come from the per-season episode counts, so releases named `Show - 1080` match too.
- Source **SeaDex** (the recommended releases of a show, by AniList id) needs no key. It lists
  only public-tracker torrents; private-tracker entries are skipped.

## Debrid accounts

Add accounts under **Accounts**, then pick one per addon.

- **TorBox**: one account can be shared by several people. You set how many ("People who can
  share this account"). TorBox's "concurrent slots" limit uncached downloads, not viewers, so
  cached playback doesn't use them. Cache status is shown on each result.
- **Real-Debrid**: one key per person. Real-Debrid streams to one place at a time, and its
  cache can't be checked in advance, so results show cache status as unknown.

Check each provider's terms before sharing an account between people. Account sharing may not
be allowed. That decision, and its consequences, are yours.

**Cached and uncached playback.** By default ("Cached only" on in the addon's filters) a
click never starts a real download: if a release isn't cached, the player shows a short
status video instead, and known-uncached results are hidden.

On a TorBox account you can turn "Cached only" off (the built-in "Everything (TorBox
downloads)" template does). Uncached results are then listed after the cached ones, and
playing one queues the download on TorBox: the player shows the `downloading` video, and the
same stream plays once TorBox has finished. New downloads are limited three ways, and each
limit shows the `busy` video:

- 5 new downloads per person per hour (`UNCACHED_ADDS_PER_PERSON_PER_HOUR` in
  `src/worker/debrid/uncached.ts`). Cached results still play once that is reached.
- A free TorBox download slot (your plan's concurrent slots).
- 60 uncached adds per hour for the whole TorBox account.

Queued downloads show up in each addon's stats. Real-Debrid always stays cached-only.

**Status videos.** When a stream can't play, the Worker redirects the player to a short video
that says why:

- `downloading`: still downloading (`downloading-40` and so on when the progress is known, in
  10% steps with a progress bar).
- `unavailable`: not cached, no playable file, or blocked.
- `invalid-key`: the debrid service rejected the API key.
- `subscription`: the debrid plan has expired or doesn't allow this.
- `no-slot`: every TorBox download slot is in use.
- `hourly-limit`: this person started their hourly maximum of new downloads.
- `down`: the debrid service isn't answering.
- `busy`: rate limit, the account's hourly download budget, or another account limit.
- `error`: anything else.

**Status rows.** Instead of an empty stream list, a person sees one labelled row that plays
the matching video: addon switched off, no usable debrid account, key rejected, plan expired,
debrid service down or rate limiting, every result hidden by the filters (with the count), or
nothing found. A rejected key or an expired plan also leads a non-empty list, since nothing in
it would play.

The videos are in `public/status/`; regenerate them with `mise run status-videos`.

### Check that Real-Debrid accepts your Worker

Real-Debrid refuses some datacenter IPs. Run an unauthenticated request from Cloudflare's
network: in the [Workers playground](https://workers.cloudflare.com/playground), use

```js
export default { fetch: () => fetch("https://api.real-debrid.com/rest/1.0/time") };
```

A plain timestamp means Real-Debrid is reachable. An error page or HTTP 403 means it blocks
Cloudflare. After adding an account, its **Test** button checks the key from your own Worker.

## Make and share an addon

1. **Templates**: start from a preset (Balanced, 4K, 1080p SDR, Mobile, …) or build your
   own filter profile.
2. **Addons → New addon**: who it's for, the addon name shown in their app, a template, and a
   debrid account (an existing one, or a new key for them).
3. Open the addon and send the person the **install link** (`/u/<token>`). It opens their
   install page, which has:
   - **Install in Stremio** and **Open in Stremio Web** buttons.
   - A **Copy manifest URL** button.
   - Steps for adding the addon in Nuvio by that URL.

   The addon's share panel also has the manifest URL and the `stremio://` link.

Each addon has its own overview (installs, plays), filters, a preview of the streams it would
return, and settings (rename, disable, change account, replace the install link).

### Catalogs

The manifest declares a fixed set of catalogs (`src/shared/browse.ts`), the same for every
addon: three "My List" slots, TMDB rows (trending, popular, top rated, now playing, upcoming,
airing today, on the air), anime rows, Airing Tonight and the Debrid library on the home board;
By Genre, By Year, By Language, Streaming Services and IMDb Top in Discover; and search for
movies, series, anime and people. An addon's `browse` settings only switch rows off (an off
row answers an empty list, which every client hides), so a settings change never needs a
reinstall. Names and order are fixed in Stremio; Nuvio users can reorder and rename rows in
the app. Rows whose provider is not built yet answer an empty list, and meta for ids other
than the library's answers 404 so clients fall back to Cinemeta.

The TMDB rows and searches (`src/worker/browse/tmdb/`) need `TMDB_API_KEY`. A page is one
TMDB request, except Trending with a genre (it reads 5–10 pages of the trending feed and
keeps that genre), title search (1–3 pages, keeping only titles that contain the query's
words) and people search (two). Pages are cached per datacenter for 1–24 hours, and built title pages in KV, both per deployed Worker version (`CF_VERSION_METADATA`), so a deploy never serves what older code built. The rows
follow the addon's `browse` language, region (now playing, upcoming, airing today, on the
air, streaming services), adult switch, certification cap and "hide unreleased" settings,
and their items carry `tmdb:` ids. Top Rated counts only titles out for six months with
2000 votes (series: 1000); Now Playing and Upcoming leave out re-releases; people search
leaves out talk shows and appearances as oneself.

This product uses the TMDB API but is not endorsed or certified by TMDB.

### Debrid library catalog

Every addon also has a **Debrid library** catalog (movies and series, with search) of what
its debrid account has finished downloading, newest first. Torrents of the same title are one
item. Titles found on TMDB (anime: also through Kitsu and the anime id mapping) open the
normal title page and the addon's normal streams; the rest open a FlareStream page whose
videos are the torrent's files. Torrents that aren't mainly video (games, disc images) are
left out. Lookups are remembered per torrent for 30 days (titles TMDB had no IMDb id for are
asked again after 7; failed lookups on the next view, after the titles not tried yet) and each
catalog page spends at most 40 lookup requests, so a large library is mapped over a few views;
while titles wait, the catalog asks apps to come back after 10 seconds instead of 2 minutes. The filters' **Show debrid library catalog** switch (on by
default) empties the catalog; the manifest stays the same, so nobody has to reinstall.

## Attribution and data sources

<a href="https://thetvdb.com/subscribe"><img src="https://thetvdb.com/images/attribution/logo1.png" alt="TheTVDB" height="40"></a>
&nbsp;
<a href="https://www.themoviedb.org"><img src="https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg" alt="TMDB" height="20"></a>

[Metadata provided by TheTVDB. Please consider adding missing information or subscribing.](https://thetvdb.com/subscribe)

This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by
TMDB.

TV schedule data from [TVmaze](https://www.tvmaze.com)
([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)). Artwork from
[fanart.tv](https://fanart.tv) when `FANART_API_KEY` is set.

FlareStream also uses MDBList, Cinemeta, IMDb, AniList, MyAnimeList, Jikan, Kitsu and the
Anime-IDs dataset for metadata; YTS, EZTV, Knaben, Torrents-CSV, Rutor, Comando, AnimeTosho,
nekoBT, TokyoTosho, SeaDex, the Debrid Media Manager hash lists and TorBox search as torrent
sources; and TorBox and Real-Debrid for playback. It is not affiliated with or endorsed by any of
them. [ATTRIBUTION.md](ATTRIBUTION.md) links every service, its terms, and which ones need a
key.

The admin UI footer shows the TheTVDB and TMDB notices, and every title page FlareStream builds
carries them as **Attribution** links, so people see them in Stremio and Nuvio too.

## Development

See `AGENTS.md`. In short:

- `mise run check` is the gate (format, lint, typecheck, 1000-line limit per file). It also
  runs on pre-commit.
- `mise exec -- vp test run` runs the tests.
- `mise run build` builds the Worker.
