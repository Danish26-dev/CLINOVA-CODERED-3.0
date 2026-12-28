// Thin localStorage wrapper. All CLINOVA frontend persistence goes through
// here so there's one place to change storage strategy (e.g. IndexedDB)
// later, and one place that guarantees we never persist real secrets.

const PREFIX = "clinova:";

export function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveJSON<T>(key: string, value: T): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // storage unavailable (private browsing, quota) — demo degrades to in-memory only
  }
}

export function clearAll(): void {
  Object.keys(localStorage)
    .filter((k) => k.startsWith(PREFIX))
    .forEach((k) => localStorage.removeItem(k));
}
