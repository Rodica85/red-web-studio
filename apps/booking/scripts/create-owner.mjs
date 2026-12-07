#!/usr/bin/env node
// Creates (or resets) a salon owner's dashboard login.
//   node scripts/create-owner.mjs --salon willow-thames --email owner@salon.co.uk --name "Emma" [--remote]
// Prints a new random password once. Only its hash is stored. Without --remote it writes to the local dev database.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword, randomToken } from "../src/auth.js";

const args = process.argv.slice(2);
const get = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const salon = get("salon"), email = (get("email") || "").toLowerCase(), name = get("name") || "";
if (!/^[a-z0-9-]{2,60}$/.test(salon || "") || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Usage: node scripts/create-owner.mjs --salon <salon-id> --email <email> [--name <name>] [--remote]");
  process.exit(1);
}

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const password = randomToken(9).match(/.{1,6}/g).join("-"); // e.g. 3f9a1c-07be42-d5e8a1
const hash = await hashPassword(password);
const sql = `INSERT INTO owners (email, salon_id, name, password_hash) VALUES (${q(email)}, ${q(salon)}, ${q(name)}, ${q(hash)})
  ON CONFLICT(email) DO UPDATE SET salon_id = excluded.salon_id, name = excluded.name, password_hash = excluded.password_hash, failed_logins = 0, locked_until = NULL;
DELETE FROM sessions WHERE email = ${q(email)};`;

const dir = mkdtempSync(join(tmpdir(), "red-owner-"));
const file = join(dir, "owner.sql");
writeFileSync(file, sql, { mode: 0o600 });
try {
  execFileSync("npx", ["wrangler", "d1", "execute", "red-booking", args.includes("--remote") ? "--remote" : "--local", `--file=${file}`], { stdio: "inherit" });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\nLogin for ${email} (${salon}):\n  password: ${password}\nGive it to the salon owner privately. Run this again to reset it.`);
