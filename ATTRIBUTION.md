# Attribution and data sources

FlareStream holds no catalogue of its own. Every title, image, rating and torrent it shows comes
from the services below, each under its own terms. FlareStream is not affiliated with,
endorsed, certified or approved by any of them; all names, logos and trademarks belong to their
owners.

Services marked **keyed** are only called when the instance owner sets that key; **keyless**
ones are called without an account. Torrent sources are off until the owner adds them under
**Sources**.

## Required notices

These providers require attribution shown to the people who see their data. FlareStream shows
TheTVDB's and TMDB's notices in the admin UI footer and as **Attribution** links on every title
page it builds (shown by Stremio and Nuvio); a title page that shows fanart.tv artwork also gets
an "Artwork from fanart.tv" link. TVmaze is credited in the admin UI footer. All are repeated
here.

### TheTVDB

<a href="https://thetvdb.com/subscribe"><img src="https://thetvdb.com/images/attribution/logo1.png" alt="TheTVDB" height="40"></a>

[Metadata provided by TheTVDB. Please consider adding missing information or subscribing.](https://thetvdb.com/subscribe)

- Used for: series and anime episode lists, season/episode mapping, ids. API v4
  (`api4.thetvdb.com`). **Keyed** (`TVDB_API_KEY`, optional `TVDB_PIN`).
- Terms: [API information](https://thetvdb.com/api-information) — attribution with a direct link
  to [TheTVDB.com](https://thetvdb.com) must be displayed to end users viewing metadata from the
  API.

### TMDB

<a href="https://www.themoviedb.org"><img src="https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg" alt="TMDB" height="20"></a>

This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by
TMDB.

- Used for: titles, descriptions, cast, genres, images (`image.tmdb.org`), search and the
  Discover / popular / trending catalogs (`api.themoviedb.org`). **Keyed** (`TMDB_API_KEY`).
- Terms: [API terms of use](https://www.themoviedb.org/api-terms-of-use),
  [logos and attribution](https://www.themoviedb.org/about/logos-attribution).

### TVmaze

TV schedule data from [TVmaze](https://www.tvmaze.com), licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

- Used for: the TV schedule catalog (`api.tvmaze.com`). **Keyless.**
- Terms: [TVmaze API](https://www.tvmaze.com/api) — credit TVmaze as the source and link back
  to it; ShareAlike applies to the data.

### fanart.tv

Artwork (logos, backgrounds, posters) from [fanart.tv](https://fanart.tv); each image stays the
property of its creator.

- Used for: artwork when the owner picks fanart.tv for logos, backgrounds or posters
  (`webservice.fanart.tv`, `assets.fanart.tv`). **Keyed** (`FANART_API_KEY`); TMDB images
  otherwise. Title pages showing a fanart.tv image carry an "Artwork from fanart.tv" link.
- Terms: [get an API key](https://fanart.tv/get-an-api-key/) — publicly available programs must
  tell their users about fanart.tv and the images they use; no commercial use without written
  consent.

## Metadata, ratings and catalogs

| Service                                               | Used for                                                                                                                                              | Access                    | Terms                                                                                        |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------- |
| [MDBList](https://mdblist.com)                        | list slots, IMDb Top 250 lists, multi-source ratings (`api.mdblist.com`)                                                                              | keyed (`MDBLIST_API_KEY`) | [mdblist.com](https://mdblist.com); ratings belong to the sites MDBList collects them from   |
| [Cinemeta](https://www.stremio.com) (Stremio)         | IMDb-based metadata fallback, IMDb ratings, the IMDb Top fallback (`v3-cinemeta.strem.io`)                                                            | keyless                   | public Stremio addon                                                                         |
| [IMDb](https://www.imdb.com)                          | title suggestions by IMDb id (`v2.sg.media-imdb.com`), IMDb links on title pages                                                                      | keyless                   | [conditions of use](https://www.imdb.com/conditions); IMDb is a trademark of IMDb.com, Inc.  |
| Metahub (Stremio)                                     | poster images by IMDb id for list items (`images.metahub.space`)                                                                                      | keyless                   | public Stremio image service                                                                 |
| [MyAnimeList](https://myanimelist.net)                | anime catalogs and ranking (`api.myanimelist.net`)                                                                                                    | keyed (`MAL_CLIENT_ID`)   | [API license and developer agreement](https://myanimelist.net/static/apiagreement.html)      |
| [Jikan](https://jikan.moe)                            | MyAnimeList data (`api.jikan.moe`): genre lists, characters, aired episodes, and the rest when no `MAL_CLIENT_ID` is set; unofficial, not MyAnimeList | keyless                   | [Jikan](https://github.com/jikan-me/jikan-rest) (MIT); MyAnimeList's terms apply to its data |
| [Kitsu](https://kitsu.app)                            | anime catalogs, search and details, Kitsu id mappings (`kitsu.io`)                                                                                    | keyless                   | [kitsu.app](https://kitsu.app)                                                               |
| [Anime-IDs](https://github.com/Kometa-Team/Anime-IDs) | AniDB / MyAnimeList / AniList → TVDB / IMDb / TMDB id map (`raw.githubusercontent.com`)                                                               | keyless                   | MIT licence                                                                                  |

## Torrent sources

Each is a source kind the owner may add; the address can be changed to a mirror. FlareStream
reads search results (names, sizes, seeders and info hashes) and hosts no torrents or files.

| Source                                                                             | What it reads                                                         | Access                          |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------- |
| YTS                                                                                | films by IMDb id through its JSON API (default `movies-api.accel.li`) | keyless                         |
| [EZTV](https://eztvx.to)                                                           | TV episodes by IMDb id through its JSON API                           | keyless                         |
| [Knaben](https://knaben.org)                                                       | its search API over public trackers (`api.knaben.org`)                | keyless                         |
| [Torrents-CSV](https://torrents-csv.com)                                           | its open database of public torrents                                  | keyless                         |
| [Rutor](https://rutor.info)                                                        | Russian-language search pages                                         | keyless                         |
| [Comando](https://comando1.com)                                                    | Brazilian Portuguese releases through its WordPress API               | keyless                         |
| [AnimeTosho](https://animetosho.org)                                               | anime by AniDB id or title (`feed.animetosho.net`)                    | keyless                         |
| [nekoBT](https://nekobt.to)                                                        | anime search API                                                      | keyless                         |
| [TokyoTosho](https://www.tokyotosho.info)                                          | anime RSS search                                                      | keyless                         |
| [SeaDex](https://seadex.moe)                                                       | hand-picked best anime releases by AniList id                         | keyless                         |
| [Debrid Media Manager hash lists](https://github.com/debridmediamanager/hashlists) | shared hash lists (`api.github.com`, `raw.githubusercontent.com`)     | keyless (optional GitHub token) |
| [TorBox search](https://torbox.app)                                                | TorBox's torrent search API (`search-api.torbox.app`)                 | the TorBox account's key        |

The owner can also add their own Torznab indexers (Jackett, Prowlarr, BitMagnet and the like),
Zilean instances, other Stremio addons and a self-hosted torrent database; those are whatever the
owner points them at.

## Debrid services

Playback, cache checks and the library catalog use the debrid account each addon is given. Each
person's use is subject to that service's terms.

| Service                                | Used for                                                                                                                                                                         |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [TorBox](https://torbox.app)           | cache checks, downloads, library, playback links (`api.torbox.app`); TorBox also lists each file's OpenSubtitles hash, which FlareStream passes to players for subtitle matching |
| [Real-Debrid](https://real-debrid.com) | cache checks, downloads, library, playback links (`api.real-debrid.com`)                                                                                                         |
