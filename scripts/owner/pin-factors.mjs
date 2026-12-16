// Pins the owner (00-security.md, C-02 and C-36): app_metadata.role = "owner" and app_metadata.factors = the IDs of the
// authenticators you name. The server refuses every signed-in request with `factor_changed` while the verified
// authenticators of the account differ from this list. Run it on your own computer:
//   node --env-file=.env.local scripts/owner/pin-factors.mjs <owner email> <factor id>... [--subset]
// It prints the account's authenticators first, and writes only when the IDs you give are exactly its verified ones:
// an authenticator you did not add blocks pinning instead of being pinned. --subset pins some of them on purpose (PT-31).
// Reads SUPABASE_URL and SUPABASE_SECRET_KEY; prints names and IDs of authenticators, never a key.
import { createClient } from "@supabase/supabase-js";
import { pathToFileURL } from "node:url";

export const USAGE = "Usage: node --env-file=.env.local scripts/owner/pin-factors.mjs <owner email> <factor id>... [--subset]";
const NOT_YOURS = "If you did not add it yourself, do not pin: remove it in Supabase (Authentication → Users → this account → "
  + "MFA factors), sign out everywhere, change the password, then run this again.";

/** Prints the account's authenticators, then pins `ids` if they are its verified ones; throws, writing nothing, otherwise. */
export async function pinFactors(admin, { email, ids, subset = false }, log = console.log) {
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
  log(`Authenticators of ${email} in Supabase now:`);
  for (const factor of data.factors) {
    log(`  ${factor.id}  ${factor.factor_type}  ${factor.status}  added ${factor.created_at}  ${factor.friendly_name || "(no name)"}`);
  }
  const verified = data.factors.filter(factor => factor.status === "verified").map(factor => factor.id);
  if (!verified.length) throw new Error("No verified authenticator yet: sign in on the site and add one first");

  if (!ids.length) throw new Error(`Name the authenticators to pin by their IDs above. ${USAGE}`);
  if (new Set(ids).size !== ids.length) throw new Error("An ID is given twice");
  const unknown = ids.filter(id => !verified.includes(id));
  if (unknown.length) throw new Error(`Not a verified authenticator of this account: ${unknown.join(", ")}`);
  const left = verified.filter(id => !ids.includes(id));
  if (left.length && !subset) {
    throw new Error(`The account has a verified authenticator you did not name: ${left.join(", ")}. ${NOT_YOURS} `
      + "To pin only some on purpose (PT-31), add --subset.");
  }

  const factors = [...ids].sort();
  const update = await admin.auth.admin.updateUserById(owner.id, { app_metadata: { ...owner.app_metadata, role: "owner", factors } });
  if (update.error) throw new Error(`Could not save: ${update.error.code ?? update.error.status}`);
  log(`Pinned ${factors.length} authenticator(s) and the owner role for ${email}.`);
  if (left.length) log(`Left out on purpose (--subset): ${left.join(", ")}. The site answers factor_changed until all are pinned.`);
  else if (factors.length < 2) log("Only one authenticator: add a backup one on the account page and pin both.");
  return factors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const subset = args.includes("--subset");
  const [email, ...ids] = args.filter(arg => arg !== "--subset");
  try {
    if (!email?.includes("@") || ids.some(id => id.startsWith("-"))) throw new Error(USAGE);
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) throw new Error("Set SUPABASE_URL and SUPABASE_SECRET_KEY");
    const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    await pinFactors(admin, { email: email.trim().toLowerCase(), ids, subset });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
