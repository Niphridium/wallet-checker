import { savedRiskProfile, type SavedRiskProfile } from "@/lib/cases/risk-preview";

export type ProfileAccount = { url: string; publicKey: string; owner: string };
const profileKey = "wallet_checker_risk_profile";

export async function ownProfile(account: ProfileAccount, token: string, signal?: AbortSignal, profile?: SavedRiskProfile) {
  const response = await fetch(new URL("/auth/v1/user", account.url), {
    method: profile ? "PUT" : "GET", cache: "no-store", signal,
    headers: { apikey: account.publicKey, Authorization: "Bearer " + token, "Content-Type": "application/json" },
    ...(profile && { body: JSON.stringify({ data: { [profileKey]: profile } }) }),
  });
  if (!response.ok) throw new Error("profile_unavailable");
  const user = await response.json();
  if (user.id !== account.owner) throw new Error("profile_unavailable");
  const stored = user.user_metadata?.[profileKey];
  return stored == null ? undefined : savedRiskProfile.parse(stored);
}

