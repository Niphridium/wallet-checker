/**
 * Space in the database by part (00-security.md, section 8; C-39), as core_space() measures it. `database` is the
 * whole database against the 400 MB mark; the other parts are the tables of today's site. `audit` is the journal (C1):
 * past its 20 MB its rows are still written from the reserve up to 450 MB. `signals` holds the signals and tasks of
 * «Входящие» (C2): at its 30 MB no new signal or own task is saved. `flows`: drafts, versions and runs of the
 * schemes (D1a, 50 MB); at its cap no new run starts. `market`: the uploaded market files (MS1, 40 MB); at its cap an
 * upload is refused.
 */
export const SPACE_PARTS = ["database", "cases", "audit", "signals", "flows", "market", "guest_copies", "other"] as const;
export type SpacePart = { part: (typeof SPACE_PARTS)[number]; bytes: number; cap: number; added30d: number | null };
/** One measurement: the parts and when they were measured (ISO time of the server). */
export type Space = { measuredAt: string; parts: SpacePart[] };
export type SpaceWarning = { part: SpacePart["part"]; bytes: number; cap: number; full: boolean; reachedAt: number | null };

const DAY = 86_400_000;

/** Rows of core_space() that name a known part with sizes; anything else is dropped. */
export function spaceParts(rows: unknown): SpacePart[] | null {
  if (!Array.isArray(rows)) return null;
  const parts = rows.flatMap(row => {
    const part = SPACE_PARTS.find(name => name === row?.part);
    const bytes = Number(row?.bytes), cap = Number(row?.cap);
    const added = row?.added_30d === null || row?.added_30d === undefined ? null : Number(row.added_30d);
    return part && Number.isFinite(bytes) && Number.isFinite(cap) && cap > 0 && (added === null || Number.isFinite(added))
      ? [{ part, bytes, cap, added30d: added }] : [];
  });
  return parts.some(part => part.part === "database") ? SPACE_PARTS.flatMap(name => parts.filter(part => part.part === name)) : null;
}

/**
 * Parts at 80 % of their cap or above. `reachedAt` is the day the cap is reached at the pace of the last 30 days,
 * null when the pace is not measured or is zero; a full part is reached now.
 */
export function spaceWarnings(parts: SpacePart[], now: number): SpaceWarning[] {
  return parts.filter(part => part.bytes >= 0.8 * part.cap).map(part => {
    const full = part.bytes >= part.cap;
    const perDay = (part.added30d ?? 0) / 30;
    const reachedAt = full ? now : perDay > 0 ? now + Math.ceil((part.cap - part.bytes) / perDay) * DAY : null;
    return { part: part.part, bytes: part.bytes, cap: part.cap, full, reachedAt };
  });
}
