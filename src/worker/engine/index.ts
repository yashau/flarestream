/**
 * Release-intelligence engine: pure functions, no I/O. See EngineApi in ../core/types.ts.
 */
import type { EngineApi } from "../core/types.ts";
import { applyFilters } from "./filter.ts";
import { formatStream } from "./format.ts";
import { matchesRequest } from "./match.ts";
import { selectFile } from "./select-file.ts";
import { parseRelease } from "./title.ts";

export const engine: EngineApi = {
  parseRelease,
  matchesRequest,
  selectFile,
  applyFilters,
  formatStream,
};

export { applyFilters, formatStream, matchesRequest, parseRelease, selectFile };
