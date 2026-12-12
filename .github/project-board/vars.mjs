// The [vars] of wrangler.toml, for the scripts run under Node next to the
// Worker (backfill.mjs, report-check.mjs): the values the Worker runs with.
// The Worker itself gets them from Cloudflare, and never imports this file.
import { readFileSync } from "node:fs";

const toml = readFileSync(new URL("./wrangler.toml", import.meta.url), "utf8");

// wranglerVar(name): the string value of `name = "..."`, or undefined.
export const wranglerVar = (name) => new RegExp(`^\\s*${name}\\s*=\\s*"([^"]*)"\\s*$`, "m").exec(toml)?.[1];
