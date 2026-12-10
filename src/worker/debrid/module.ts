/**
 * The Worker side of a debrid service: what one provider module exports and the registry
 * (registry.ts) maps its id to. Everything that differs between services goes through
 * this; callers never branch on provider ids. The service's names, labels and capability
 * flags are its descriptor (src/shared/debrid-providers.ts), shared with the admin UI.
 *
 * Checklist for a new service: docs/adding-a-debrid-provider.md.
 */
import type { DebridProviderDescriptor } from "@shared/debrid-providers.ts";
import type { DebridFile, DebridProvider, EngineApi, SourceCache } from "../core/types.ts";
import type { LearnedCachedColumn } from "../db/learned-store.ts";
import type { ProbeCtx } from "../diagnostics/probe.ts";
import type { LibraryEntry } from "../library/groups.ts";
import type { HttpOptions } from "../lib/http.ts";
import type { ErrorReading } from "./common.ts";
import type { LibraryAdmin } from "./library-admin.ts";
import type { LibraryItem } from "./library-items.ts";

export interface DebridDeps {
  selectFile: EngineApi["selectFile"];
  cache?: KVNamespace;
}

/** Per-request options of a library read (the caller's pool-limited fetch, signal, timeout). */
export type LibraryHttp = Pick<HttpOptions, "fetch" | "signal" | "timeoutMs">;

export interface LibraryFilesDeps {
  apiKey: string;
  /** accountKeyHash of the account, for cache keys */
  accountHash: string;
  cache: SourceCache;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

export interface DebridHealthCheck {
  /** every host the module calls (diagnostics/hosts.test.ts checks the Worker names no other) */
  hosts: readonly string[];
  /**
   * One cheap authenticated account call through ctx (counted, time-limited). Returns a short
   * description ("pro plan", "premium"); throws BadData when the answer is not an account.
   * Never returns or throws the key.
   */
  check: (ctx: ProbeCtx, apiKey: string) => Promise<string>;
}

export interface DebridModule {
  readonly descriptor: DebridProviderDescriptor;
  /** the streaming client: availability check, resolve to a link, account test */
  create: (apiKey: string, deps: DebridDeps) => DebridProvider;
  /** reads the service's error body for toDebridError (auth / rate limit / account limits …) */
  readError: (body: unknown) => ErrorReading;
  /** diagnostics check of a stored account */
  health: DebridHealthCheck;
  /**
   * The account's FINISHED torrents (debrid-library source, library catalog). Present
   * exactly when descriptor.capabilities.libraryListing. Throws HttpError / DebridError.
   */
  fetchLibrary?: (apiKey: string, http: LibraryHttp) => Promise<LibraryItem[]>;
  /**
   * File lists of library torrents, for services whose checkAvailability lists no files
   * (library catalog). Absent: the catalog takes files from checkAvailability.
   */
  libraryFiles?: (
    entries: readonly LibraryEntry[],
    deps: LibraryFilesDeps,
  ) => Promise<Map<string, DebridFile[]>>;
  /**
   * Lists and removes torrents (library clean-up). Present exactly when
   * descriptor.capabilities.libraryCleanup.
   */
  libraryAdmin?: (apiKey: string, opts: { timeoutMs?: number }) => LibraryAdmin;
  /**
   * learned_hashes column that records when a hash was last seen cached on this service;
   * null: not recorded (a new service needs no migration).
   */
  learnedCachedColumn: LearnedCachedColumn | null;
}
