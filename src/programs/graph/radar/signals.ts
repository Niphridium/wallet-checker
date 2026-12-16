/** Radar events with a rise of risk are signals (ADR-047). Other events stay in the address history only. */
export function riseSignals<Query extends { not(column: string, operator: string, value: unknown): Query }>(query: Query) {
  return query.not("changes->rise", "is", null);
}
