const FORMATTER_CACHE_LIMIT = 64;
const formatters = new Map<string, Intl.DateTimeFormat>();

function cacheKey(locale: string, options: Intl.DateTimeFormatOptions): string | null {
  const prototype = Object.getPrototypeOf(options);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const descriptors = Object.getOwnPropertyDescriptors(options);
  // Implicit local timezones must follow system changes immediately. Accessors
  // and coercible objects keep Intl's native reads rather than being read twice.
  if (typeof descriptors.timeZone?.value !== "string") return null;
  const entries: Array<[string, unknown]> = [];
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (!("value" in descriptor)) return null;
    const value: unknown = descriptor.value;
    if (value !== null && !["undefined", "string", "boolean", "number"].includes(typeof value)) return null;
    if (value !== undefined) entries.push([key, value]);
  }
  entries.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  return JSON.stringify([locale, entries]);
}

/** Reuse complete explicit-timezone formats without fixing a local default. */
export function getDateTimeFormatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = cacheKey(locale, options);
  if (key === null) return new Intl.DateTimeFormat(locale, options);
  const cached = formatters.get(key);
  if (cached) {
    formatters.delete(key);
    formatters.set(key, cached);
    return cached;
  }
  const formatter = new Intl.DateTimeFormat(locale, options);
  formatters.set(key, formatter);
  if (formatters.size > FORMATTER_CACHE_LIMIT) formatters.delete(formatters.keys().next().value!);
  return formatter;
}

/** Teams saved before timezone metadata keep the demo calendar. */
export const LEGACY_TEAM_TIME_ZONE = "Asia/Shanghai";

const validCalendarDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** Saved dates keep their day; precise instants use the task's team's calendar. */
export function taskCalendarDate(value?: string | null, timeZone = LEGACY_TEAM_TIME_ZONE): string | null {
  if (!value) return null;
  if (validCalendarDate(value)) return value;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    || !validCalendarDate(value.slice(0, 10))) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  try {
    const parts = getDateTimeFormatter("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(time));
    const part = (type: string) => parts.find(item => item.type === type)?.value;
    return `${part("year")}-${part("month")}-${part("day")}`;
  } catch { return null; }
}
