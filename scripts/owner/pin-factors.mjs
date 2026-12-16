// Pins the owner: app_metadata.role = "owner" and app_metadata.factors = the IDs of the verified authenticators
// (00-security.md, C-05 and C-36). The server refuses every signed-in request with `factor_changed` while the
// verified authenticators differ from this list. Run it on your own computer after adding or removing an authenticator:
//   node --env-file=.env.local scripts/owner/pin-factors.mjs owner@example.com
// Reads SUPABASE_URL and SUPABASE_SECRET_KEY; prints names and IDs of authenticators, never a key.
import { createClient } from "@supabase/supabase-js";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || process.argv.length !== 3) throw new Error("Usage: node --env-file=.env.local scripts/owner/pin-factors.mjs <owner email>");
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) throw new Error("Set SUPABASE_URL and SUPABASE_SECRET_KEY");
const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

const users = [];
for (let page = 1; ; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
  if (error) throw new Error(`Could not list accounts: ${error.code ?? error.status}`);
  users.push(...data.users);
  if (data.users.length < 1000) break;
}
const owner = users.find(user => user.email?.toLowerCase() === email);
if (!owner) throw new Error("No account with this email");
const others = users.filter(user => user.id !== owner.id && user.app_metadata?.role === "owner");
if (others.length) throw new Error(`${others.length} other account(s) have the owner role; remove it in Supabase first`);

const { data, error } = await admin.auth.admin.mfa.listFactors({ userId: owner.id });
if (error) throw new Error(`Could not list authenticators: ${error.code ?? error.status}`);
const verified = data.factors.filter(factor => factor.status === "verified");
if (!verified.length) throw new Error("No verified authenticator yet: sign in on the site and add one first");

const factors = verified.map(factor => factor.id).sort();
const update = await admin.auth.admin.updateUserById(owner.id, { app_metadata: { ...owner.app_metadata, role: "owner", factors } });
if (update.error) throw new Error(`Could not save: ${update.error.code ?? update.error.status}`);
console.log(`Owner role and ${factors.length} pinned authenticator(s) for ${email}:`);
for (const factor of verified) console.log(`  ${factor.friendly_name || "(no name)"}  ${factor.id}  added ${factor.created_at}`);
if (factors.length < 2) console.log("Only one authenticator: add a backup one on the account page and run this again.");
