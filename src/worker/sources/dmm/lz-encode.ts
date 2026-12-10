/**
 * Test-only encoder for the URL-safe LZ format decoded by lz.ts (builds fixtures; the
 * Worker never compresses). Mirrors the decoder: dictionary codes start 2 bits wide, grow
 * one bit each time the dictionary fills the width, literals are added on first use.
 */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$";

class BitWriter {
  private out: string[] = [];
  private value = 0;
  private filled = 0;

  write(code: number, width: number): void {
    for (let bit = 0; bit < width; bit++) {
      this.value = (this.value << 1) | ((code >> bit) & 1);
      if (++this.filled === 6) this.flushChar();
    }
  }

  private flushChar(): void {
    this.out.push(ALPHABET[this.value] as string);
    this.value = 0;
    this.filled = 0;
  }

  finish(): string {
    if (this.filled > 0) {
      this.value <<= 6 - this.filled;
      this.flushChar();
    }
    return this.out.join("");
  }
}

export function encodeUriLz(input: string): string {
  if (input === "") return "";
  const writer = new BitWriter();
  const dict = new Map<string, number>();
  const notYetSent = new Set<string>();
  let next = 3;
  let width = 2;
  let untilWider = 2;
  const grow = () => {
    if (--untilWider === 0) {
      untilWider = 2 ** width;
      width++;
    }
  };
  const emit = (w: string) => {
    if (notYetSent.has(w)) {
      const code = w.charCodeAt(0);
      writer.write(code < 256 ? 0 : 1, width);
      writer.write(code, code < 256 ? 8 : 16);
      grow();
      notYetSent.delete(w);
    } else {
      writer.write(dict.get(w) as number, width);
    }
    grow();
  };

  let w = "";
  for (const c of input.split("")) {
    if (!dict.has(c)) {
      dict.set(c, next++);
      notYetSent.add(c);
    }
    const wc = w + c;
    if (dict.has(wc)) {
      w = wc;
      continue;
    }
    emit(w);
    dict.set(wc, next++);
    w = c;
  }
  if (w !== "") emit(w);
  writer.write(2, width);
  return writer.finish();
}

/** A hash list page as the repo stores it (data: the list, or a raw fragment string). */
export function hashlistPage(data: unknown): string {
  const frag = typeof data === "string" ? data : encodeUriLz(JSON.stringify(data));
  return [
    "<!doctype html>",
    "<html>",
    "<head>",
    "<meta charset=UTF-8>",
    "<title>Debrid Media Manager Hash List</title>",
    "<style>iframe{border:none;position:absolute;top:0;left:0;width:100%;height:100%}</style>",
    "</head>",
    "<body>",
    `<iframe src="https://debridmediamanager.com/hashlist#${frag}"></iframe>`,
    "</body>",
    "</html>",
  ].join("\n");
}
