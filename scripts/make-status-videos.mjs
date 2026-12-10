#!/usr/bin/env node
// Regenerates the status videos in public/status/ (played instead of a stream when the
// debrid service can't serve it; see src/worker/routes/play.ts).
//
//   mise run status-videos        (uses the ffmpeg pinned on that task in mise.toml)
//
// Reproducible: the text is drawn with the 5x7 bitmap font below into a raw PPM image (no
// font files, no drawtext/freetype), then ffmpeg loops that still image into a short H.264
// MP4 with bit-exact flags and no metadata. Same ffmpeg version => same bytes.
// When the pictures change, bump VERSION so players and CDNs fetch the new files.
import { execFileSync, execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const VERSION = 1;
const OUT_DIR = "public/status";
const WIDTH = 1280;
const HEIGHT = 720;
const SECONDS = 6;
const FPS = 24;

/** Progress steps that get their own "downloading" video (src/worker/routes/status.ts). */
const PROGRESS_STEPS = [10, 20, 30, 40, 50, 60, 70, 80, 90];

/**
 * name -> [headline, detail, progress?] (uppercase; only glyphs in FONT). The names must
 * match STATUS_VIDEOS in src/worker/routes/status.ts.
 */
const VIDEOS = {
  downloading: ["DOWNLOADING", "TRY AGAIN IN A FEW MINUTES"],
  unavailable: ["NOT AVAILABLE", "ON YOUR DEBRID SERVICE"],
  busy: ["DEBRID SERVICE IS BUSY", "TRY AGAIN LATER"],
  error: ["SOMETHING WENT WRONG", "TRY ANOTHER STREAM"],
  "invalid-key": ["DEBRID KEY REJECTED", "ASK THE ADDON OWNER TO UPDATE IT"],
  subscription: ["DEBRID SUBSCRIPTION EXPIRED", "ASK THE ADDON OWNER TO RENEW IT"],
  "no-slot": ["NO FREE DOWNLOAD SLOT", "PICK A CACHED STREAM OR WAIT"],
  "hourly-limit": ["HOURLY DOWNLOAD LIMIT REACHED", "CACHED STREAMS STILL PLAY"],
  down: ["DEBRID SERVICE IS DOWN", "TRY AGAIN IN A FEW MINUTES"],
  disabled: ["THIS ADDON IS SWITCHED OFF", "ASK THE ADDON OWNER"],
  "not-found": ["NO STREAMS FOUND", "TRY AGAIN LATER"],
  filtered: ["ALL STREAMS FILTERED OUT", "YOUR FILTERS HID EVERY RESULT"],
  ...Object.fromEntries(
    PROGRESS_STEPS.map((p) => [
      `downloading-${p}`,
      [`DOWNLOADING ${p}%`, "TRY AGAIN IN A FEW MINUTES", p],
    ]),
  ),
};

const BG = [17, 17, 19];
const HEADLINE = [245, 245, 245];
const DETAIL = [170, 170, 178];
const BRAND = [246, 130, 31];

// 5 columns x 7 rows per glyph; "#" = ink.
const FONT = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  G: [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".####"],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  J: ["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "#.#.#", ".#.#."],
  X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  0: [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  1: ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  2: [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  3: ["#####", "...#.", "..#..", "...#.", "....#", "#...#", ".###."],
  4: ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  5: ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  6: ["..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
  7: ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  8: [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  9: [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
  "%": ["##...", "##..#", "...#.", "..#..", ".#...", "#..##", "...##"],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  ".": [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};
const ADVANCE = 6; // glyph width + 1 column of spacing

function canvas() {
  const px = Buffer.alloc(WIDTH * HEIGHT * 3);
  for (let i = 0; i < WIDTH * HEIGHT; i++) px.set(BG, i * 3);
  return px;
}

/** Draws `text` centred horizontally with its top at `y`, `scale` pixels per font dot. */
function drawText(px, text, y, scale, color) {
  const width = (text.length * ADVANCE - 1) * scale;
  let x0 = Math.round((WIDTH - width) / 2);
  for (const ch of text) {
    const glyph = FONT[ch];
    if (!glyph) throw new Error(`no glyph for ${JSON.stringify(ch)}`);
    glyph.forEach((row, gy) => {
      for (let gx = 0; gx < 5; gx++) {
        if (row[gx] !== "#") continue;
        for (let dy = 0; dy < scale; dy++) {
          const rowStart = ((y + gy * scale + dy) * WIDTH + x0 + gx * scale) * 3;
          for (let dx = 0; dx < scale; dx++) px.set(color, rowStart + dx * 3);
        }
      }
    });
    x0 += ADVANCE * scale;
  }
}

/** Largest scale (<= max) at which `text` fits in 92% of the width. */
const fit = (text, max) =>
  Math.max(1, Math.min(max, Math.floor((WIDTH * 0.92) / (text.length * ADVANCE - 1))));

const BAR_WIDTH = 640;
const BAR_HEIGHT = 16;
const BAR_TRACK = [52, 52, 58];

function fillRect(px, x0, y0, w, h, color) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) px.set(color, (y * WIDTH + x) * 3);
  }
}

function picture([headline, detail, progress]) {
  const px = canvas();
  const hs = fit(headline, 10);
  const ds = fit(detail, 6);
  const block = 7 * hs + 5 * ds + 7 * ds;
  const top = Math.round((HEIGHT - block) / 2) - 20;
  drawText(px, headline, top, hs, HEADLINE);
  drawText(px, detail, top + 7 * hs + 5 * ds, ds, DETAIL);
  if (progress !== undefined) {
    // progress bar under the text, filled to `progress` percent
    const x0 = Math.round((WIDTH - BAR_WIDTH) / 2);
    const y0 = top + block + 5 * ds;
    fillRect(px, x0, y0, BAR_WIDTH, BAR_HEIGHT, BAR_TRACK);
    fillRect(px, x0, y0, Math.round((BAR_WIDTH * progress) / 100), BAR_HEIGHT, BRAND);
  }
  drawText(px, "FLARESTREAM", HEIGHT - 7 * 3 - 40, 3, BRAND);
  return Buffer.concat([Buffer.from(`P6\n${WIDTH} ${HEIGHT}\n255\n`, "ascii"), px]);
}

// mise exposes ffmpeg as a .cmd shim on Windows, which only runs through a shell; the
// arguments below contain no spaces or shell metacharacters, so that is safe.
const WIN = process.platform === "win32";
function ffmpeg(args) {
  if (!WIN) return execFileSync("ffmpeg", args, { stdio: "inherit" });
  if (args.some((a) => /[\s&|<>^"%()!]/.test(a))) throw new Error(`unsafe argument: ${args}`);
  return execSync(["ffmpeg", ...args].join(" "), { stdio: "inherit" });
}

const work = mkdtempSync(join(tmpdir(), "status-videos-"));
try {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const [name, lines] of Object.entries(VIDEOS)) {
    const image = join(work, `${name}.ppm`);
    writeFileSync(image, picture(lines));
    const out = join(OUT_DIR, `${name}-v${VERSION}.mp4`);
    // prettier-ignore
    ffmpeg([
      "-hide_banner", "-loglevel", "error", "-y",
      "-loop", "1", "-framerate", String(FPS), "-i", image,
      "-t", String(SECONDS),
      "-c:v", "libx264", "-preset", "veryslow", "-tune", "stillimage", "-crf", "28",
      "-pix_fmt", "yuv420p", "-profile:v", "high", "-level", "4.0",
      "-threads", "1", "-fflags", "+bitexact", "-flags:v", "+bitexact",
      "-map_metadata", "-1", "-movflags", "+faststart",
      out,
    ]);
    console.log(`wrote ${out}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
