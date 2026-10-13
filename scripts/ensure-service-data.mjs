// Service address lists are not published in the repository. A fresh clone (or CI)
// gets small synthetic samples so the app builds and tests run; real lists come from
// scripts/import-services.py. Production must never fall back to the samples.
import { copyFile, access } from "node:fs/promises";

const files = ["services-tron.json", "services-bitcoin-index.json"];
for (const name of files) {
  const real = new URL(`../data/${name}`, import.meta.url);
  try {
    await access(real);
  } catch {
    if (process.env.VERCEL) {
      console.error(`data/${name} is missing: deploy from a checkout with the real service lists.`);
      process.exit(1);
    }
    await copyFile(new URL(`../data/${name.replace(".json", ".sample.json")}`, import.meta.url), real);
    console.warn(`data/${name} not found — using the synthetic sample.`);
  }
}
