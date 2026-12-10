# Adding a debrid provider

A debrid service is one **descriptor** (shared by the Worker and the admin UI) plus one
**Worker module** registered under the service's id. Nothing else in the code names a
service: routes, the pipeline, diagnostics, the stream labels and the admin UI read the
descriptor's capability flags or ask the registry. A guard test fails if a provider id
string appears anywhere else.

## Checklist

### 1. Id and descriptor (`src/shared/debrid-providers.ts`)

- Add the id to `DEBRID_PROVIDERS` (lowercase letters, no separators, e.g. `"newdebrid"`).
  The id is stored in D1 (`debrid_accounts.provider`) and in cache keys: never rename it.
  No migration is needed (since migration 0018 the column takes any non-empty id).
- Add its entry to `DEBRID_PROVIDER_INFO`:
  - `name`: display name, exactly as the service writes it.
  - `short`: 2-3 capital letters for stream names (`[TB⚡]`); unique.
  - `summary`: one sentence for the add-account service picker (what it reports, how many
    people can share a key).
  - `key.help` / `key.url`: where the person finds the API key; `url` is an `https` page.
  - `maxAddons`: `null` when the owner chooses how many people share one account, else
    `{ fixed, reason, note }` (the API refuses any other number with `reason`; the UI shows
    `note`).
  - `capabilities`: set each flag to what the API really does. The UI and the Worker branch
    on these:
    - `cacheCheck` / `cacheCheckBatch`: can it say "cached" before adding? Without it
      results show ❓ and rank after cached ones.
    - `addMagnet`, `fileSelection`, `clientIp`, `accountInfo`, `downloadSlots`.
    - `uncachedDownloads`: may a click start a real download (with "Cached only" off)?
      Only for services with a queue and limits FlareStream can respect.
    - `libraryListing`: the account's finished torrents (debrid-library source and the
      library catalog). `libraryCleanup`: torrents FlareStream added can be removed.

### 2. Worker module (`src/worker/debrid/<id>*.ts`)

Name every file of the service `src/worker/debrid/<id>.ts`, `<id>-api.ts`, `<id>-library.ts`,
`<id>-module.ts` … (the guard test allows provider ids only there). Keep each under 400
lines; the gate refuses 1000.

- **Client** (`<id>.ts`): `create<Name>Provider(apiKey, deps)` returning a `DebridProvider`
  (`src/worker/core/types.ts`):
  - `checkAvailability(hashes)`: a map with every requested hash; `{ cached: null }` for all
    without a cache check (and no request). List files when the API does.
  - `resolve(target)`: never throws. Invalid hash → error result without a request. Use
    `LinkCache` (`common.ts`) for links, `chooseFile` for the file, `toDebridError` +
    `errorResult` for failures (auth, rate limit, account limits, network). Respect
    `target.allowUncached`: without it, never leave an uncached download in the account.
    Report `added` (the provider's torrent id) when this resolve added a torrent (library
    clean-up).
  - `test()`: an account check for the admin UI (`{ ok, detail }`: plan, expiry).
  - Use `fetchJson` (`lib/http.ts`) with `label`, `secrets: [apiKey]` and a timeout. Never put
    the key in a URL (prefer an `Authorization` header), a log line or an error message.
- **Error reading**: `read<Name>Error(body): ErrorReading` maps the service's error codes to
  `ResolveErrorCode` (`auth`, `rate_limited`, `account_limit`, `no_slot`, `subscription`,
  `blocked`, `failed` …).
- **Library** (when `libraryListing`): `fetchLibrary(apiKey, http)` → finished torrents as
  `LibraryItem` (`library-items.ts`: `libraryItem`, `videoFacts`). When `checkAvailability`
  lists no files, also `libraryFiles(entries, deps)` (see `library/rd-files.ts`).
- **Clean-up** (when `libraryCleanup`): `libraryAdmin(apiKey, opts)` → `{ list, remove }`
  (`library-admin.ts`).
- **Module object** (`<id>-module.ts`): a `DebridModule` (`module.ts`) with the descriptor,
  `create`, `readError`, the optional library parts, `learnedCachedColumn: null` (only the
  original two services have a learned-hash column; add one only with a migration and a
  reason), and `health`:
  - `hosts`: every host the module calls (`new URL(BASE).host`).
  - `check(ctx, apiKey)`: one cheap authenticated account call through `ctx.json`; returns a
    short description ("premium"), throws `BadData` when the answer is not an account.

### 3. Registry (`src/worker/debrid/registry.ts`)

Add `<id>: <name>Module` to `DEBRID_MODULES`. The type requires an entry for every id.

### 4. Tests

- `<id>.test.ts` next to the client: mock `fetch` (`sources/fetch-mock.ts`); never call the
  real API. Cover availability, resolve (cached, not cached with and without
  `allowUncached`, failed torrents, every mapped error code), link caching and `test()`.
- `<id>-library.test.ts` when it has a library or clean-up.
- `registry.test.ts` checks the new module automatically: descriptor fields, capabilities
  against what the module implements, health hosts, no key in messages, invalid hashes, the
  id guard. `diagnostics/hosts.test.ts` checks that every host the module names has the
  health check, and allows the descriptor's `key.url` host.
- See every new test fail first (break the behaviour on a throwaway branch).

### 5. Attribution and docs

- If the service's terms require attribution, add it (`src/shared/attribution.ts`,
  `ATTRIBUTION.md`); list the service and its API host in `ATTRIBUTION.md` either way.
- README: the features table row (⚡) and the **Debrid accounts** section (one bullet: who
  can share a key, whether cache status is known, uncached downloads).
