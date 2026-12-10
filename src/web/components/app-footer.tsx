import { TMDB_ATTRIBUTION, TVDB_ATTRIBUTION } from "@shared/attribution.ts";

/** Attribution TheTVDB and TMDB require wherever their data is shown (logos hotlinked). */
export function AppFooter() {
  return (
    <footer className="mx-auto flex w-full max-w-6xl flex-col gap-3 border-t px-4 py-4 text-xs text-muted-foreground md:px-6">
      <div className="flex items-center gap-3">
        <a
          href={TVDB_ATTRIBUTION.subscribeUrl}
          target="_blank"
          rel="noreferrer"
          className="shrink-0"
        >
          <img src={TVDB_ATTRIBUTION.logo} alt={TVDB_ATTRIBUTION.name} className="h-5 w-auto" />
        </a>
        <p>
          <a
            href={TVDB_ATTRIBUTION.subscribeUrl}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2 hover:text-foreground"
          >
            {TVDB_ATTRIBUTION.text}
          </a>
        </p>
      </div>
      <div className="flex items-center gap-3">
        <a href={TMDB_ATTRIBUTION.url} target="_blank" rel="noreferrer" className="shrink-0">
          <img src={TMDB_ATTRIBUTION.logo} alt={TMDB_ATTRIBUTION.name} className="h-3 w-auto" />
        </a>
        <p>{TMDB_ATTRIBUTION.text}</p>
      </div>
      <p>
        TV schedule data from{" "}
        <a
          href="https://www.tvmaze.com"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-foreground"
        >
          TVmaze
        </a>{" "}
        (CC BY-SA 4.0). Artwork from fanart.tv when its key is set.
      </p>
      <p>
        More data sources and their terms:{" "}
        <a
          href="https://github.com/yashau/flarestream/blob/main/ATTRIBUTION.md"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-foreground"
        >
          ATTRIBUTION.md
        </a>
      </p>
    </footer>
  );
}
