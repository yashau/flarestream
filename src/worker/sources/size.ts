/**
 * Sizes read from display text ("1.4 GB", "700 MiB"). A displayed size is rounded to its
 * last digit, and sites write "GB" for both 10^9 and 2^30 bytes, so the byte count is only
 * known within a margin. That margin travels with the result (SourceResult.sizeTolerance)
 * so the same release reported exactly by one source and rounded by another still matches
 * (see same-release.ts). Exact byte counts carry no tolerance.
 */

const DECIMAL: Record<string, number> = { k: 1e3, m: 1e6, g: 1e9, t: 1e12 };
const BINARY: Record<string, number> = { k: 1024, m: 1024 ** 2, g: 1024 ** 3, t: 1024 ** 4 };

export interface DisplaySize {
  bytes: number;
  /** the true size lies within bytes ± tolerance; 0 = exact */
  tolerance: number;
}

/**
 * "1.4" + "GB" → 1.4e9 bytes, tolerance covering the rounding (±0.05) and the GB/GiB
 * ambiguity (up to 1.45 × 2^30). "GiB"/"MiB"/... are binary only; "B"/"bytes" are exact.
 * Accepts "," as the decimal separator. null for anything unreadable or not positive.
 */
export function readDisplaySize(amount: string, unit: string): DisplaySize | null {
  const text = amount.trim().replace(",", ".");
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const n = Number(text);
  const decimals = text.split(".")[1]?.length ?? 0;
  const half = 0.5 * 10 ** -decimals;
  const u = unit.trim().toLowerCase();
  if (!(n > 0)) return null;
  if (u === "b" || u === "byte" || u === "bytes") return { bytes: Math.round(n), tolerance: 0 };
  const m = /^([kmgt])(i?)b$/.exec(u);
  const prefix = m?.[1];
  if (!m || !prefix) return null;
  const bin = BINARY[prefix] ?? 0;
  const dec = DECIMAL[prefix] ?? 0;
  if (m[2]) return { bytes: Math.round(n * bin), tolerance: Math.ceil(half * bin) };
  const bytes = Math.round(n * dec);
  // either meaning of the prefix, each rounded: the widest distance from `bytes`
  const high = (n + half) * Math.max(bin, dec);
  const low = (n - half) * Math.min(bin, dec);
  return { bytes, tolerance: Math.ceil(Math.max(high - bytes, bytes - low)) };
}

/** the size fields of a result: exact sizes carry no tolerance */
export function sizeFields(size: DisplaySize | null): {
  sizeBytes: number | null;
  sizeTolerance?: number;
} {
  if (!size) return { sizeBytes: null };
  return size.tolerance > 0
    ? { sizeBytes: size.bytes, sizeTolerance: size.tolerance }
    : { sizeBytes: size.bytes };
}
