// Copies the Supabase keys and the cron secret from .env.local to the production environment on Vercel.
// Values go to the Vercel CLI through stdin, so they do not appear in the process list or in the output.
import { chmod, readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";

/** A fixed CLI version: this process hands it the database secret key. Update on purpose. */
const VERCEL_CLI = "vercel@69.2.0";

let file = await readFile(".env.local", "utf8");
if (!/^CRON_SECRET=/m.test(file)) {
  file = file.trimEnd() + "\nCRON_SECRET=" + randomBytes(32).toString("hex") + "\n";
  await writeFile(".env.local", file, { mode: 0o600 });
  await chmod(".env.local", 0o600);
}
const env = Object.fromEntries(file.split(/\r?\n/)
  .filter(l => l && !l.startsWith("#") && l.includes("="))
  .map(l => {
    const p = l.indexOf("=");
    return [l.slice(0, p), l.slice(p + 1).replace(/^['"]|['"]$/g, "")];
  }));
for (const name of ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "CRON_SECRET"]) {
  if (!env[name]) throw new Error("Missing " + name);
  const status = await new Promise((resolve, reject) => {
    const p = spawn("npx", ["--yes", VERCEL_CLI, "env", "add", name, "production", "--force"], { stdio: ["pipe", "pipe", "pipe"] });
    p.stdin.end(env[name]);
    p.on("error", reject);
    p.on("close", resolve);
  });
  console.log(name + ": " + (status === 0 ? "saved" : "failed"));
  if (status !== 0) process.exit(1);
}
