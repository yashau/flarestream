<h1 align="center">
  <img src="public/favicon.svg" alt="FlareStream: an orange lightning bolt" width="96"><br>
  FlareStream
</h1>

<p align="center">
  <strong>A private Stremio / Nuvio addon for several people, with no infrastructure to run.</strong><br>
  The addons, the admin UI, the database, the caches and the schedules all live in one Cloudflare Worker.
</p>

<p align="center">
  <a href="https://github.com/yashau/flarestream/actions/workflows/ci.yml"><img src="https://github.com/yashau/flarestream/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://workers.cloudflare.com"><img src="https://img.shields.io/badge/runs%20on-Cloudflare%20Workers-f97316.svg?logo=cloudflare&logoColor=white" alt="Runs on Cloudflare Workers"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/TypeScript-7-3178c6.svg?logo=typescript&logoColor=white" alt="TypeScript 7"></a>
  <a href="LICENSE.md"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-f97316.svg" alt="License: PolyForm Noncommercial 1.0.0"></a>
</p>

<p align="center">
  ☁️ <b>one Worker, nothing to host</b> &nbsp;·&nbsp; 👥 <b>an addon per person</b> &nbsp;·&nbsp; ⚡ <b>TorBox and Real-Debrid</b><br>
  🔎 <b>many torrent sources at once</b> &nbsp;·&nbsp; 🎯 <b>filters and templates</b> &nbsp;·&nbsp; 🎬 <b>TMDB / TVDB catalogs</b>
</p>

<p align="center">
  <a href="#-quick-start">Quick start</a> ·
  <a href="#-features">Features</a> ·
  <a href="#-screenshots">Screenshots</a> ·
  <a href="#-requirements">Requirements</a> ·
  <a href="#-cloudflare-access">Access</a> ·
  <a href="#-users-and-sign-in">Users</a> ·
  <a href="#-development">Development</a> ·
  <a href="#-attribution-and-data-sources">Attribution</a> ·
  <a href="#-license">License</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/addons-dark.webp">
  <img src="docs/images/addons.webp" alt="The admin UI's Addons page: five addons, one per person, each with its debrid account, status, last seen time and 30-day installs, searches, plays and errors">
</picture>

---

**No servers.** FlareStream is a single Cloudflare Worker: the addon endpoints, the admin web UI
and its API, the database (D1), the caches (KV and the Cache API) and the scheduled jobs (cron
triggers). There is no VPS, Docker image, container or database server to host, patch or keep
running. One `cf deploy` creates the database and the KV namespace and ships everything.

What it does need: a Cloudflare account with a hostname, the Workers plan described under
[Requirements](#-requirements) (the Paid plan for some sources), a TMDB API key (the other API keys are optional), and a TorBox or Real-Debrid account.

**One addon per person.** The owner manages everything in an admin web UI behind Cloudflare
Access. Each person gets their own addon, with its own filters and debrid account, installed from
a personal link. Streams come from the torrent sources the owner configures, titles and catalogs
from TMDB, TVDB, IMDb and the anime services, and playback from TorBox or Real-Debrid.

|     | At a glance                                                                                     |
| --- | ----------------------------------------------------------------------------------------------- |
| ☁️  | One Worker: the admin UI (React SPA), the admin API (`/api/*`) and the addons (`/u/<token>/…`)  |
| 🗄️  | D1 for accounts, addons, templates, sources, usage and learned hashes; KV for caches            |
| 🔐  | Debrid API keys and source secrets encrypted at rest (AES-256-GCM), never returned by the API   |
| 🛡️  | Admin UI and API behind Cloudflare Access; each addon's link is its own secret                  |
| 👥  | People sign in to manage their own addons; admins manage everyone's                             |
| 📦  | The manifest never depends on settings, so changing an addon's settings never needs a reinstall |

## 🚀 Quick start

You need [mise](https://mise.jdx.dev), a Cloudflare account with a zone for your hostname, the
[Cloudflare Access](#-cloudflare-access) applications (their AUD tag is a secret) and the
[secrets](#secrets) below. The full walkthrough is under [Deploy](#-deploy).

```sh
mise install && mise run install
mise exec -- pnpm exec cf auth login
# set FLARESTREAM_DOMAIN in mise.local.toml, put the secrets in .dev.vars.production, then:
mise exec -- pnpm exec cf deploy --secrets-file .dev.vars.production
mise run db-migrate
```

Then open your hostname, add a debrid account, pick a template and create an addon. Send the
person its install link.

## ✨ Features

|     | Feature                                                                                       | Where                                          |
| --- | --------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| ⚡  | TorBox and Debrid-Link (shared by several addons), Real-Debrid and Premiumize (one per addon) | [Debrid](#-debrid-accounts)                    |
| ⬇️  | Uncached playback that queues the TorBox, Premiumize or Debrid-Link download                  | [Debrid](#-debrid-accounts)                    |
| 📺  | Status videos that tell the player why a stream can't play                                    | [Debrid](#-debrid-accounts)                    |
| 🔎  | Torznab, Zilean, other addons and public sites, all at once                                   | [Sources](#-torrent-sources)                   |
| 🎯  | Filters, templates, language rules and stream label styles                                    | [Filters](#-filters-templates-and-stream-text) |
| 🎬  | Home rows, Discover, search and title pages from TMDB and more                                | [Catalogs](#-catalogs-and-metadata)            |
| 📊  | Installs, plays, errors and devices per addon                                                 | [Usage](#-instance-usage-and-devices)          |
| 👥  | Users with their own addons, templates and accounts                                           | [Users](#-users-and-sign-in)                   |

### ⚡ Debrid accounts

Add accounts under **Debrid accounts**, then pick one per addon.

- **TorBox**: one account can be shared by several addons; you set how many. Cache status is
  checked before playing. TorBox's concurrent slots limit uncached downloads, not viewers.
- **Real-Debrid**: one addon per account. Real-Debrid can't report cache status in advance, so
  its results show as unknown, and it always stays cached-only.
- **Premiumize**: one addon per account. Cache status is checked before playing; with "Cached only"
  off, a click on an uncached result starts a Premiumize transfer (at most 20 per account and
  hour), and later clicks show its progress.
- **Debrid-Link**: one account can be shared by several addons; you set how many. Debrid-Link
  can't report cache status in advance either, so its results show as unknown and playing one
  checks it. With "Cached only" off, an uncached result queues the download (at most 10 per hour
  for the whole account). Its **Test** button warns when Debrid-Link flags your Worker's address
  as a server.

> [!IMPORTANT]
> **Read your provider's terms before sharing an account.** FlareStream only lets you decide
> how many addons use one key; it can't decide whether your provider allows that. Some
> providers restrict sharing: Debrid-Link's terms, for example, list "Sharing account" and
> "Sharing generated links" among prohibited uses, and say breaking them gets the account
> blocked. Whether and how you share an account is up to you, and at your own risk.
> Terms: [TorBox](https://torbox.app/terms), [Real-Debrid](https://real-debrid.com/terms),
> [Premiumize](https://www.premiumize.me/legal), [Debrid-Link](https://debrid-link.com/tos).

Each service is one descriptor and one Worker module; adding another is a checklist:
[docs/adding-a-debrid-provider.md](docs/adding-a-debrid-provider.md).

**Uncached playback (TorBox, Premiumize, Debrid-Link).** With "Cached only" off (the built-in "Everything (TorBox
downloads)" template), uncached results are listed after the cached ones and playing one queues
the download. New downloads are limited to 5 per person per hour, a free TorBox download slot,
and 60 per hour for the whole account. An addon can also prepare the next episode after one
plays ("precache next").

**Status videos.** When a stream can't play, the player gets a short video that says why
(`downloading` with progress, `unavailable`, `invalid-key`, `subscription`, `no-slot`,
`hourly-limit`, `down`, `busy`, `error`, …), and an empty or unusable stream list shows one
labelled row instead. The videos are in `public/status/`; regenerate them with
`mise run status-videos`.

**Library clean-up.** Per account, preview and remove torrents FlareStream itself added by
playback (unwatched for N days, everything it added, or downloads stuck for 24 hours), with an
optional daily run. Nothing else in the account is touched.

### 🔎 Torrent sources

Every search asks all enabled sources at once (at most five connections, a timeout per source
inside an overall budget). A failing source is a warning, never a failed search. Results are
merged by info hash, and releases with the same title and size are collapsed. Manage sources
under **Sources**; a template or addon can limit which ones it uses.

| Kind                    | Sources                                                                                                                                                                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🧠 Built in, always on  | **Learned hashes** (releases matched in earlier searches and plays, kept in D1, forgotten after 180 days unseen); **Debrid library** (what is already in the playing addon's own debrid account, ranked like cached) |
| 🏠 Self-hosted or yours | **Torznab**, **Stremio addon**, **Zilean**, **Shared torrent database**                                                                                                                                              |
| 🌐 Public, no account   | **YTS**, **EZTV**, **Knaben**, **Torrents-CSV**, **Rutor**                                                                                                                                                           |
| 🎌 Anime                | **AnimeTosho**, **nekoBT**, **TokyoTosho**, **SeaDex**                                                                                                                                                               |
| 📋 Hash lists           | **DMM hash lists** (needs the Workers Paid plan)                                                                                                                                                                     |

<details>
<summary><b>Source details</b>: what each one reads, and what it needs</summary>

Self-hosted or your own:

- **Torznab**: any Torznab feed (for example a Jackett indexer). The Worker must reach it over
  HTTPS on a hostname (Workers can't fetch bare IP addresses), e.g. through a Cloudflare Tunnel.
- **Stremio addon**: the torrent streams of another Stremio addon (its URL is the secret).
- **Zilean**: your own Zilean instance (optional API key).
- **Shared torrent database**: a third-party server (its URL is required) that collects torrent
  hashes seen by other addon instances, looked up by IMDb id. It may change or disappear.

Public sites, no account needed, each with a changeable base URL for mirrors:

- **YTS** (films) and **EZTV** (TV episodes and season packs), by IMDb id.
- **Knaben** (an index of public trackers), **Torrents-CSV** and **Rutor** (Russian), by title.
- Anime: **AnimeTosho** (by AniDB id or title), **nekoBT**, **TokyoTosho** and **SeaDex**
  (recommended releases by AniList id).
- **DMM hash lists**: Debrid Media Manager's shared hash lists
  ([debridmediamanager/hashlists](https://github.com/debridmediamanager/hashlists), no licence
  file: decide for yourself), imported into D1 by the 15-minute cron. It needs the Workers Paid
  plan (roughly 0.5–1 GB of D1, growing; the first import takes about two days). Set
  `GITHUB_TOKEN` to avoid GitHub's unauthenticated rate limit.

Public sites may rate-limit or block Cloudflare's addresses. When one answers 429 or 403, it is
paused for its Retry-After (one to fifteen minutes).

</details>

### 🎯 Filters, templates and stream text

- **Templates** are reusable filter profiles. Presets: Balanced, Home theater 4K, 4K HDR10 TV
  (no DV), 1080p SDR, Mobile / data saver, Everything (TorBox downloads). An addon starts from a
  template and can be edited on its own.
- **Filters**: resolutions, release source, codec, HDR / Dolby Vision, audio and channels, size
  (overall and per resolution), bitrate, season packs, seeders, keywords and regular
  expressions, release groups, required / excluded / preferred languages, adult content,
  unreleased titles, result limits and sort order. The addon's preview shows what it would
  return.
- **Original-language rules**: "if the title's original language is X, prefer audio Y with
  subtitles Z", first match wins. They rank, never hide.
- Whatever the sort, what the account can play now comes first: torrents already in the debrid
  account, then cached ones, then the rest.
- **Stream labels**: each name starts with the service and cache state, e.g. `[TB⚡]` cached,
  `[TB⬇️]` not cached, `[RD❓]` unknown. The text style is Default, Compact, TV-safe (no emoji),
  Detailed, or Custom name / description templates with placeholders (`{tag}`, `{resolution}`,
  `{size}`, `{languages}`, …). The style is applied when serving, so changing it never
  re-searches.

### 🎬 Catalogs and metadata

The manifest is the same for every addon and never depends on settings, so changing an addon's
settings never needs a reinstall: a switched-off row just answers an empty list.

- **Home rows**: TMDB trending, popular, top rated, now playing, upcoming, airing today, on the
  air; anime trending, airing, this season, top, upcoming (MyAnimeList, Kitsu); Airing Tonight
  (TVmaze); three "My List" slots (MDBList lists, TMDB lists, collections or discover queries);
  and the **Debrid library** (the account's finished downloads, mapped to TMDB titles where
  possible).
- **Discover**: by genre, year, language, streaming service, and IMDb Top (MDBList, or Cinemeta
  without a key).
- **Search**: movies, series, anime, and titles by person.
- **Title pages** from TMDB (with TVDB episode order optional), artwork from fanart.tv or TMDB,
  and an optional ratings line from MDBList. Addons accept `tt`, `tmdb:`, `tvdb:`, `kitsu:`,
  `mal:` and `anilist:` ids; anime ids are mapped through Kitsu and the
  [Anime-IDs](https://github.com/Kometa-Team/Anime-IDs) dataset (MIT licence).
- Per addon: language, region, certification cap, adult titles, hidden unreleased titles,
  anime search engine, cast count.

### 📊 Instance, usage and devices

- **Instance** page: which integrations are configured, **Test all** (one real request per
  integration), and **Provider health**: one small live request to every outside service, made
  from the Worker, so it shows what Cloudflare's addresses get.
- Each addon's overview shows installs, plays, recent activity and **Devices**: the players
  and apps that used it in the last 90 days, by IP address, with location and approximate
  request counts.
- **Replace install link** in an addon's settings stops the old link at once.

### 🧊 Caches and warm-up

Every cache lives for one deployed Worker version: KV keys and Cache API entries carry the
version id (`CF_VERSION_METADATA`), so a deploy never serves what older code built. Only a few
rate-limit and quota guards survive a deploy. After a deploy, `POST /api/warmup` builds the
slow caches (today the anime id index); the first request of a new version and every cron event
also warm them, as a fallback.

Two crons run: daily at 03:17 UTC (delete usage events older than 180 days, stale learned
hashes, pack pins and devices; the optional library clean-up) and every 15 minutes (imports for
sources that need one, such as DMM, only while one is enabled).

## 📸 Screenshots

All data in these is made up.

<table>
  <tr>
    <td width="50%"><img src="docs/images/overview.webp" alt="An addon's overview: installs, searches, plays, errors and queued downloads for 30 days, a daily chart and recent plays"></td>
    <td width="50%"><img src="docs/images/users.webp" alt="The Users page: five people with their role, status and counts of addons, templates and accounts, and the sign-in list in sync"></td>
  </tr>
  <tr>
    <td align="center"><sub>An addon's overview</sub></td>
    <td align="center"><sub>Users and the synced sign-in list</sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/images/preview-dark.webp" alt="An addon's Preview tab in the dark theme: four cached streams for a film, with their labels, descriptions and sizes"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><sub>Preview: exactly what one person gets for a title, after their filters (dark theme)</sub></td>
  </tr>
</table>

## 📋 Requirements

- **Cloudflare account** with a zone for a custom hostname (e.g. `stream.example.com`). The
  Worker caches with the Cache API, which does nothing on `*.workers.dev`.
- **Workers plan.** The Worker uses D1, KV, the Cache API, two cron triggers and version
  metadata, all available on the Free plan. The **Paid plan** is required for the DMM hash lists
  (D1 size and import CPU) and recommended otherwise: the Free plan's 10 ms of CPU per request,
  50 subrequests per request and 1,000 KV writes a day are tight for searches across many
  sources and for building the anime id index.
- **Cloudflare Zero Trust** (Access) for the admin UI; its free plan is enough.
- **[mise](https://mise.jdx.dev)**, which installs the pinned toolchain (`mise.toml`): Node
  26.15.0, pnpm 12.28.0, Vite+ (`vp`) 1.10.0 and the Cloudflare CLI (`cf`) 1.0.0. Don't use
  globally installed copies.
- **A TorBox or Real-Debrid account** per addon (or a shared TorBox account).

### Secrets

Every secret below is declared in `cloudflare.config.ts` and must be set; set unused optional
ones to an empty string.

<details>
<summary><b>The secrets table</b>: 4 required, 7 optional</summary>

| Secret                     | Required | What for                                                                          |
| -------------------------- | -------- | --------------------------------------------------------------------------------- |
| `ACCESS_TEAM_DOMAIN`       | yes      | Access team domain, e.g. `myteam.cloudflareaccess.com` (empty locally)            |
| `ACCESS_AUD`               | yes      | Application Audience (AUD) tag of the admin Access application (empty locally)    |
| `ENCRYPTION_KEY`           | yes      | base64 of 32 random bytes; encrypts debrid keys and source secrets                |
| `TMDB_API_KEY`             | yes      | TMDB v3 API key or v4 read access token: titles, id mapping, catalogs, search     |
| `TVDB_API_KEY`, `TVDB_PIN` | optional | TVDB episode numbering and ids; empty `TVDB_PIN` if the key has no subscriber PIN |
| `MAL_CLIENT_ID`            | optional | MyAnimeList anime catalogs (a keyless source is used without it)                  |
| `FANART_API_KEY`           | optional | fanart.tv logos and backgrounds (TMDB artwork otherwise)                          |
| `MDBLIST_API_KEY`          | optional | "My List" slots bound to MDBList lists, IMDb Top 250 and the ratings line         |
| `GITHUB_TOKEN`             | optional | GitHub token (no scopes) for the DMM hash list import                             |
| `CF_ACCESS_API_TOKEN`      | optional | Cloudflare API token that keeps the Access policy in step with the users (below)  |

</details>

IMDb needs no key. Make an `ENCRYPTION_KEY` with
`mise exec -- node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`, and
keep it: losing it makes every stored debrid key unreadable.

## 🔒 Cloudflare Access

The admin UI and `/api/*` must be private; the addon URLs (`/u/*`) must stay public, because
Stremio and Nuvio can't sign in.

<details>
<summary><b>Setting up the two Access applications</b> and a service token</summary>

In Cloudflare One, under **Access → Applications**, create two self-hosted applications:

1. **Admin**: your hostname (e.g. `stream.example.com`), no path. A reusable **Allow** policy
   including your own email (see [Users and sign-in](#-users-and-sign-in)). Its AUD tag is
   `ACCESS_AUD`.
2. **Addons**: the same hostname, path `u/*`. Policy **Bypass**, including **Everyone**.

The more specific path wins, so `/u/*` skips Access. The Worker also checks the Access JWT
itself on every `/api/*` request, so a missing or misconfigured policy fails closed.

For scripts (such as the warm-up call after a deploy), create a **service token** under
**Access → Service credentials** and add a **Service Auth** policy that includes it to the admin
application. Requests then send `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers.

</details>

Each addon lives at `/u/<token>/`, where the token is 32 random bytes. Anyone with the link can
use that addon, so share it like a password, and replace it if it leaks.

## 👥 Users and sign-in

Add people under **Users**; only they can sign in. Each person manages their own addons,
templates and debrid accounts; admins manage everyone's, and can let a person use one of their
debrid accounts. Use any Access login method for the admin application (an identity provider,
or a one-time PIN by email) with a reusable Allow policy (**Access → Policies**). The login
method proves an email; the policy decides who gets in, and FlareStream also turns away any
signed-in email that has no enabled user.

<details>
<summary><b>Keeping the Access policy in sync</b> automatically</summary>

When configured, FlareStream manages that policy: after every user is added, disabled,
enabled or deleted it rewrites the policy's include list to exactly the enabled users' emails
(always keeping the root admin and `BOOTSTRAP_ADMIN_EMAIL`), leaving the policy's other
settings as they are. It refuses to write an empty list. The Users page shows whether the
policy matches and has **Sync now**; a daily cron fixes any drift. It needs three settings:

- `CF_ACCESS_API_TOKEN` (secret): an account API token with the permission
  **Access: Apps and Policies — Edit** on your account, and nothing else.
- `FLARESTREAM_CF_ACCOUNT_ID`: your account id.
- `FLARESTREAM_ACCESS_POLICY_ID`: the id of the reusable Allow policy.

Put the last two in `mise.local.toml` next to `FLARESTREAM_DOMAIN`; they are deployed as
plain-text variables `CF_ACCOUNT_ID` and `ACCESS_POLICY_ID`. Without all three (set
`CF_ACCESS_API_TOKEN` to an empty string when unused), add each person's email to the
policy by hand when you add them under **Users**, and remove it when you remove them.

</details>

The root admin (the first admin, claimed by `FLARESTREAM_BOOTSTRAP_ADMIN_EMAIL` or the first
sign-in) can't be deleted, disabled or demoted, and only it may change its own nickname. It
always has all access: its addons may use every debrid account, whoever owns it, without
grants. Its own debrid accounts are managed by it alone: other admins can't edit, test, clean
up, delete, grant or revoke them, but may use one the root grants them.

## 🚢 Deploy

1. Install the toolchain and dependencies, and log in:

   ```sh
   mise install
   mise run install            # pnpm install --frozen-lockfile
   mise exec -- pnpm exec cf auth login
   ```

2. Set the custom hostname in a git-ignored `mise.local.toml` (comma-separate several), so it
   stays out of the repository:

   ```toml
   [env]
   FLARESTREAM_DOMAIN = "stream.example.com"
   ```

3. Put every secret in a git-ignored file such as `.dev.vars.production` (`NAME=value` lines,
   see [Secrets](#secrets)) and deploy. The first deploy provisions the D1 database
   (`flarestream`) and the KV namespace:

   ```sh
   mise exec -- pnpm exec cf deploy --secrets-file .dev.vars.production
   ```

   To change one secret later: `mise exec -- pnpm exec cf workers secrets update <NAME>`, or
   redeploy with the file.

4. Apply the D1 migrations after the first deploy and whenever `migrations/` changes (it looks
   the database up by name; add `-- --id <uuid>` to skip the lookup):

   ```sh
   mise run db-migrate
   ```

5. Warm the new version's caches with a service token:

   ```sh
   curl -X POST https://stream.example.com/api/warmup \
     -H "CF-Access-Client-Id: <client-id>" \
     -H "CF-Access-Client-Secret: <client-secret>"
   ```

   It answers with the version and each item's status (`fresh`, `built`, `busy` or `failed`);
   one that takes over 25 seconds keeps running in the background (`"status": "started"`).

Then open the hostname, add a debrid account, pick or build a template, and create an addon.
Send the person its install link (`/u/<token>`): the install page has **Install in Stremio**,
**Open in Stremio Web**, **Copy manifest URL** and steps for Nuvio.

<details>
<summary><b>Check that Real-Debrid accepts your Worker</b></summary>

Real-Debrid refuses some datacenter addresses. In the
[Workers playground](https://workers.cloudflare.com/playground), run

```js
export default { fetch: () => fetch("https://api.real-debrid.com/rest/1.0/time") };
```

A plain timestamp means it is reachable. After adding an account, its **Test** button checks the
key from your own Worker.

</details>

## 🧰 Development

```sh
mise install
mise run install
mise run db-migrate-local   # local D1 used by `cf dev`
mise run dev                # cf dev
```

For local secrets create a git-ignored `.dev.vars` with the names from [Secrets](#secrets).
Leave `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` empty: the admin API is then open on localhost only.
Local D1 and KV state lives in `.cloudflare/state`.

- `mise exec -- pnpm run check` (or `mise run check`) is the gate: format, lint, typecheck and
  a hard limit of 1000 lines per file. It runs on pre-commit; never skip it.
- `mise exec -- vp test run` runs the tests (`*.test.ts` next to each module, no network).
- `mise run build` builds the Worker; `mise exec -- pnpm exec cf workers types` regenerates
  binding types.

<details>
<summary><b>Repository layout</b></summary>

- `src/shared/`: contracts shared by the Worker and the admin UI (filters, browse, sources,
  API).
- `src/worker/`: the Hono app. `sources/` torrent sources, `debrid/` TorBox and Real-Debrid,
  `meta/` and `browse/` metadata and catalogs, `anime/` id mapping, `engine/` parsing,
  filtering, ranking and stream text, `routes/` the addon and admin API.
- `src/web/`: the admin SPA (React, TanStack Router / Query / Form, shadcn `base-nova`).
- `migrations/`: D1 migrations. `scripts/`: the line-count gate, D1 migrate and status videos.
- `docs/images/`: the README screenshots.

</details>

Conventions (toolchain, tests, Worker runtime rules, secrets) are in [AGENTS.md](AGENTS.md).

## 🙏 Attribution and data sources

<a href="https://thetvdb.com/subscribe"><img src="https://thetvdb.com/images/attribution/logo1.png" alt="TheTVDB" height="40"></a>
&nbsp;
<a href="https://www.themoviedb.org"><img src="https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg" alt="TMDB" height="20"></a>

[Metadata provided by TheTVDB. Please consider adding missing information or subscribing.](https://thetvdb.com/subscribe)

This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by
TMDB.

TV schedule data from [TVmaze](https://www.tvmaze.com)
([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)). Artwork from
[fanart.tv](https://fanart.tv) when `FANART_API_KEY` is set.

The admin UI footer shows the TheTVDB, TMDB and TVmaze notices, and every title page FlareStream
builds carries the TheTVDB and TMDB notices as **Attribution** links (plus "Artwork from
fanart.tv" when it shows fanart.tv artwork), so people see them in Stremio and Nuvio too.
FlareStream is not affiliated with or endorsed by any service it uses.
[ATTRIBUTION.md](ATTRIBUTION.md) lists every service, what it is used for, its terms, and which
ones need a key.

## 📜 License

FlareStream is free to use, change and share for any **noncommercial** purpose: personal use,
use with family and friends, study, research and hobby projects. Commercial use, including
selling it, selling access to it or running it as a paid service, is not allowed.

It is released under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). Anyone who passes on
a copy must include those terms and this notice:

> Required Notice: Copyright Yashau (https://github.com/yashau)
