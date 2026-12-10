/**
 * Decoder for the URL-safe LZ encoding Debrid Media Manager uses for hash list fragments
 * (`#<data>` after /hashlist). Format: a bit stream packed 6 bits per character over the
 * alphabet below (least significant bit first within each character's 6 bits as read
 * high-to-low), coding an LZW-style dictionary:
 *   - every code is `width` bits, little-endian bit order; `width` starts at 2 for the first
 *     code and 3 afterwards, growing by one whenever the dictionary fills the current width
 *   - code 0 / 1: a literal 8-bit / 16-bit char follows and is added to the dictionary
 *   - code 2: end of stream
 *   - any other code: a dictionary entry (or the entry about to be created: w + w[0])
 * Written from the format description; returns null for malformed input.
 */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$";
const VALUE = new Map<string, number>(ALPHABET.split("").map((ch, i) => [ch, i]));
/** each input character carries 6 bits; the reader starts at the top one */
const TOP_BIT = 32;

class BitReader {
  private readonly input: string;
  private index = 0;
  private current = 0;
  private mask = 0;
  failed = false;

  constructor(input: string) {
    this.input = input;
  }

  private nextChar(): void {
    if (this.index >= this.input.length) {
      this.failed = true;
      this.current = 0;
    } else {
      // "+" arrives as " " when the fragment went through form decoding
      const ch = this.input[this.index++] as string;
      const v = VALUE.get(ch === " " ? "+" : ch);
      if (v === undefined) this.failed = true;
      this.current = v ?? 0;
    }
    this.mask = TOP_BIT;
  }

  read(width: number): number {
    let out = 0;
    for (let bit = 0; bit < width; bit++) {
      if (this.mask === 0) this.nextChar();
      if (this.current & this.mask) out |= 1 << bit;
      this.mask >>= 1;
    }
    return out;
  }
}

/** Decodes a fragment; null when it isn't valid data in this encoding. */
export function decodeUriLz(input: string): string | null {
  if (input === "") return "";
  const reader = new BitReader(input);
  const dict: string[] = ["", "", ""];
  let width = 2;
  let untilWider = 4; // codes left before the width grows (4 = 2^2 at start)

  const first = reader.read(width);
  let w: string;
  if (first === 0) w = String.fromCharCode(reader.read(8));
  else if (first === 1) w = String.fromCharCode(reader.read(16));
  else if (first === 2) return "";
  else return null;
  dict.push(w);
  width = 3;
  const out: string[] = [w];

  const grow = () => {
    untilWider--;
    if (untilWider === 0) {
      untilWider = 2 ** width;
      width++;
    }
  };

  for (;;) {
    if (reader.failed) return null;
    let code = reader.read(width);
    if (code === 2) return out.join("");
    if (code === 0 || code === 1) {
      dict.push(String.fromCharCode(reader.read(code === 0 ? 8 : 16)));
      code = dict.length - 1;
      grow();
    }
    let entry: string;
    if (code < dict.length) entry = dict[code] as string;
    else if (code === dict.length) entry = w + w[0];
    else return null;
    out.push(entry);
    dict.push(w + entry[0]);
    grow();
    w = entry;
  }
}
