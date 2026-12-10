#!/usr/bin/env node
// Hard gate: no tracked source file may exceed MAX_LINES lines.
// oxlint's max-lines covers JS/TS during `vp lint`; this covers every tracked text file
// (CSS, SQL, HTML, JSON, Markdown, ...). Lockfiles, generated files and binaries
// (images, fonts, the status videos in public/status/) are exempt.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const MAX_LINES = 1000;
const EXEMPT = [
  /(^|\/)pnpm-lock\.yaml$/,
  /\.gen\.ts$/,
  /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|mp4)$/i,
];

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
})
  .split("\n")
  .filter((f) => f && !EXEMPT.some((re) => re.test(f)));

const offenders = [];
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue; // deleted in the working tree
  }
  const lines = text.length === 0 ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  if (lines > MAX_LINES) offenders.push(`${file}: ${lines} lines`);
}

if (offenders.length > 0) {
  console.error(
    `check-loc: ${offenders.length} file(s) exceed ${MAX_LINES} lines:\n  ${offenders.join("\n  ")}`,
  );
  process.exit(1);
}
console.log(`check-loc: ${files.length} files, all <= ${MAX_LINES} lines`);
