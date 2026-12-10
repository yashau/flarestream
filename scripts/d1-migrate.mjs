#!/usr/bin/env node
// Applies migrations/ to the D1 database.
//   node scripts/d1-migrate.mjs --local           local state used by `cf dev`
//   node scripts/d1-migrate.mjs --remote          the deployed database (looked up by name)
//   node scripts/d1-migrate.mjs --remote --id <uuid>   skip the lookup
// `cf d1 migrations apply` only accepts a database UUID (no names or binding names), so:
// locally we use the fixed LOCAL_D1_ID that cloudflare.config.ts pins for `cf dev`, and
// remotely we find the UUID of the database `cf deploy` provisioned under D1_NAME.
// Any other arguments are passed through to `cf d1 migrations apply` (e.g. --dry-run).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const config = readFileSync(new URL("../cloudflare.config.ts", import.meta.url), "utf8");

function constant(name) {
  const m = config.match(new RegExp(`export const ${name} = "([^"]+)"`));
  if (!m) throw new Error(`${name} not found in cloudflare.config.ts`);
  return m[1];
}

// The project's pinned cf CLI, run with this node (no shell, no .cmd shim on Windows).
const cfBin = fileURLToPath(new URL("../node_modules/cf/bin/cf", import.meta.url));

function cf(args, capture) {
  const res = spawnSync(process.execPath, [cfBin, ...args], {
    cwd: root,
    stdio: capture ? ["inherit", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
  });
  if (res.error) throw res.error;
  if (res.status !== 0) process.exit(res.status ?? 1);
  return res.stdout ?? "";
}

function remoteId(name) {
  const out = cf(["d1", "list", "--name", name, "--fields", "uuid,name"], true);
  const start = out.indexOf("[");
  const list = start >= 0 ? JSON.parse(out.slice(start)) : [];
  const db = list.find((d) => d.name === name);
  if (!db?.uuid) {
    console.error(
      `No D1 database named "${name}" in this account. Run \`cf deploy\` once (it creates it), ` +
        "or pass --id <uuid>.",
    );
    process.exit(1);
  }
  return db.uuid;
}

const args = process.argv.slice(2);
const local = args.includes("--local");
const remote = args.includes("--remote");
if (local === remote) {
  console.error("usage: d1-migrate.mjs --local | --remote [--id <uuid>] [cf options]");
  process.exit(2);
}
let explicitId;
const rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--id") explicitId = args[++i];
  else if (!["--local", "--remote", "--"].includes(args[i])) rest.push(args[i]);
}

const id = local ? constant("LOCAL_D1_ID") : (explicitId ?? remoteId(constant("D1_NAME")));
cf([
  "d1",
  "migrations",
  "apply",
  id,
  "--dir",
  "migrations",
  ...(local ? ["--local"] : []),
  ...rest,
]);
