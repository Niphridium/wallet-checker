const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAILY_HOUR = 3;
const RETRY_HOUR = 15;

/** Earliest configured UTC slot at or after the eligibility timestamp. */
export function monitorWindow(eligibleAt: number, includeRetry: boolean) {
  const day = Math.floor(eligibleAt / DAY_MS) * DAY_MS;
  const daily = day + DAILY_HOUR * HOUR_MS;
  const retry = day + RETRY_HOUR * HOUR_MS;
  const start = eligibleAt <= daily ? daily : includeRetry && eligibleAt <= retry ? retry : daily + DAY_MS;
  return { start, end: start + HOUR_MS };
}
