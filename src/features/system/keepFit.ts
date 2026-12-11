/** The fit before when no field of it changed, so a resize that only moves pixels gives React the same state and no render. */
export function keepFit<T extends Record<string, unknown>>(prev: T, next: T): T {
  return Object.keys(next).every((k) => prev[k] === next[k]) ? prev : next;
}
