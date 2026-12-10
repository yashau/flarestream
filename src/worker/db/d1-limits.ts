/**
 * Per-statement limits of D1 (developers.cloudflare.com/d1/platform/limits), much lower than
 * SQLite's defaults; they apply to each statement of a db.batch() too. The Node SQLite test
 * databases run with the same limits (applyD1Limits), so a statement D1 would refuse fails
 * locally.
 */

/** maximum bound parameters per query */
export const D1_MAX_PARAMS = 100;
/** maximum SELECT terms in one compound (UNION, UNION ALL, INTERSECT, EXCEPT) statement */
export const D1_MAX_COMPOUND_SELECT = 5;
/** maximum SQL statement length, in bytes */
export const D1_MAX_SQL_LENGTH = 100_000;
/** maximum arguments per SQL function */
export const D1_MAX_FUNCTION_ARGS = 127;
/** maximum bytes in a LIKE or GLOB pattern */
export const D1_MAX_LIKE_PATTERN = 50;

/** node:sqlite's DatabaseSync.limits (settable at run time) */
export interface SqliteLimits {
  variableNumber: number;
  compoundSelect: number;
  sqlLength: number;
  functionArg: number;
  likePatternLength: number;
}

/** Test-only: gives a node:sqlite database D1's per-statement limits. */
export function applyD1Limits(db: { limits: SqliteLimits }): void {
  db.limits.variableNumber = D1_MAX_PARAMS;
  db.limits.compoundSelect = D1_MAX_COMPOUND_SELECT;
  db.limits.sqlLength = D1_MAX_SQL_LENGTH;
  db.limits.functionArg = D1_MAX_FUNCTION_ARGS;
  db.limits.likePatternLength = D1_MAX_LIKE_PATTERN;
}
