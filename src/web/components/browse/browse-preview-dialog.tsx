import type { BrowsePreviewInput, BrowsePreviewResult } from "@shared/api.ts";
import { catalogGenres, type BrowseSettings, type CatalogDef } from "@shared/browse.ts";
import { useQuery } from "@tanstack/react-query";
import { CircleAlertIcon, ImageOffIcon, InfoIcon, SearchIcon } from "lucide-react";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { DialogBody, SCROLLING_DIALOG_CONTENT } from "@/components/dialog-body";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { errorMessage } from "@/lib/api-client";
import { browsePreviewQuery } from "@/lib/browse-api";
import { PREVIEW_SKIP_TEXT, TYPE_LABEL } from "@/lib/browse-settings";
import { cn } from "@/lib/utils";
import { BrowseSelect } from "./browse-select.tsx";

interface BrowsePreviewDialogProps {
  addonId: string;
  /** the row's entries (one per type); mount with a key per row so its state starts fresh */
  defs: readonly CatalogDef[];
  /** the editor's current (possibly unsaved) settings */
  browse: BrowseSettings | undefined;
  onClose: () => void;
}

function Items({ result }: { result: BrowsePreviewResult }) {
  return (
    <>
      <ul className="grid grid-cols-3 gap-3 sm:grid-cols-6">
        {result.items.map((item) => (
          <li key={item.id} className="flex min-w-0 flex-col gap-1">
            {item.poster ? (
              <img
                src={item.poster}
                alt=""
                loading="lazy"
                className="aspect-[2/3] w-full rounded-md bg-muted object-cover"
              />
            ) : (
              <div className="flex aspect-[2/3] w-full items-center justify-center rounded-md bg-muted text-muted-foreground">
                <ImageOffIcon aria-hidden />
              </div>
            )}
            <span className="line-clamp-2 text-xs [overflow-wrap:anywhere]">
              {item.name}
              {item.releaseInfo && (
                <span className="text-muted-foreground"> · {item.releaseInfo}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">
        {result.items.length < result.total
          ? `First ${result.items.length} of ${result.total} on the first page`
          : `${result.total} on the first page`}{" "}
        · {result.tookMs} ms
      </p>
    </>
  );
}

function Note({ destructive, children }: { destructive?: boolean; children: string }) {
  const Icon = destructive ? CircleAlertIcon : InfoIcon;
  return (
    <Alert variant={destructive ? "destructive" : "default"}>
      <Icon aria-hidden />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

/** Runs one catalog for the addon with the editor's settings and shows its first items. */
export function BrowsePreviewDialog({ addonId, defs, browse, onClose }: BrowsePreviewDialogProps) {
  const id = useId();
  const [type, setType] = useState(defs[0]?.type ?? "movie");
  const [genre, setGenre] = useState("");
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const def = defs.find((d) => d.type === type) ?? defs[0];
  const genres = def ? catalogGenres(def, Date.now()) : [];
  const isSearch = def?.placement === "search";

  const input: BrowsePreviewInput = {
    type,
    catalog: def?.id ?? "",
    ...(genre && !isSearch ? { genre } : {}),
    ...(isSearch ? { search } : {}),
    ...(browse ? { browse } : {}),
  };
  const preview = useQuery({
    ...browsePreviewQuery(addonId, input),
    enabled: def !== undefined && (!isSearch || search !== ""),
  });
  const result = preview.data;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={cn(SCROLLING_DIALOG_CONTENT, "sm:max-w-2xl")}>
        <DialogHeader>
          <DialogTitle>Preview: {def?.name}</DialogTitle>
          <DialogDescription>
            The first items this row shows, with the settings as they are now (saved or not).
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-3">
          {defs.length > 1 && (
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              value={[type]}
              onValueChange={(next: string[]) => {
                const t = defs.find((d) => d.type === next[0])?.type;
                if (!t) return;
                setType(t);
                setGenre("");
              }}
              aria-label="Type"
            >
              {defs.map((d) => (
                <ToggleGroupItem key={d.type} value={d.type}>
                  {TYPE_LABEL[d.type]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          {def && !isSearch && genres.length > 0 && (
            <BrowseSelect
              id={`${id}-genre`}
              label={def.placement === "discover" ? "Option" : "Genre (optional)"}
              options={[
                ...(def.placement === "discover" ? [] : [["", "Any"] as [string, string]]),
                ...genres.map((g): [string, string] => [g, g]),
              ]}
              value={genre || (def.placement === "discover" ? (genres[0] ?? "") : "")}
              onChange={setGenre}
            />
          )}
          {isSearch && (
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                // the dialog is portalled out of the filter form, but React events still bubble
                e.preventDefault();
                e.stopPropagation();
                setSearch(draft.trim());
              }}
            >
              <Field className="flex-1">
                <FieldLabel htmlFor={`${id}-q`}>Search for</FieldLabel>
                <Input
                  id={`${id}-q`}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="e.g. matrix"
                />
              </Field>
              <Button type="submit" variant="outline" disabled={draft.trim() === ""}>
                <SearchIcon data-icon="inline-start" aria-hidden />
                Search
              </Button>
            </form>
          )}

          <div aria-live="polite">
            {preview.isFetching ? (
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-6" aria-busy>
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="aspect-[2/3] w-full" />
                ))}
              </div>
            ) : preview.isError ? (
              <Note destructive>{errorMessage(preview.error)}</Note>
            ) : result?.error ? (
              <Note destructive>{`The row failed, so it would be hidden: ${result.error}`}</Note>
            ) : result?.skipped ? (
              <Note>{PREVIEW_SKIP_TEXT[result.skipped] ?? result.skipped}</Note>
            ) : result && result.items.length === 0 ? (
              <Note>Nothing came back, so the row would be hidden.</Note>
            ) : result ? (
              <Items result={result} />
            ) : null}
          </div>
        </DialogBody>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
