/**
 * Dates for the sales-document create tools.
 *
 * Lexware's invoice, quotation, credit-note, order-confirmation, delivery-note and dunning
 * endpoints take a date-time in exactly one shape, `yyyy-MM-ddTHH:mm:ss.SSSXXX`: three
 * millisecond digits and an offset (`Z` or `±hh:mm`). Anything else is a 406 — Lexware's
 * own MCP server states the rule in every create tool. A document date is a calendar day
 * to the person asking, so a bare `yyyy-MM-dd` is accepted and written out as midnight in
 * Germany, and the near-misses (no seconds, fewer or more fraction digits) are padded or
 * cut to the one shape. A value that matches neither is passed through untouched, for
 * Lexware to reject with its own message.
 *
 * Bookkeeping vouchers (`/v1/vouchers`) are not touched here: their date format was
 * verified separately against the live API (see voucherInputShape).
 */

const CALENDAR_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})$/;

const BERLIN_OFFSET = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Berlin",
  timeZoneName: "longOffset",
});

/**
 * The Europe/Berlin offset in force at local midnight of the given day, as `+01:00` or
 * `+02:00`. Read one hour before UTC midnight, which is still the local day before on both
 * switch days: the clocks change at 01:00 UTC, after local midnight in March (CET) and in
 * October (CEST) alike, so that instant has the offset midnight itself has.
 */
export function berlinMidnightOffset(year: number, month: number, day: number): string {
  const instant = new Date(Date.UTC(year, month - 1, day) - 3_600_000);
  const name = BERLIN_OFFSET.formatToParts(instant).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  return name === "GMT" ? "+00:00" : name.slice(3);
}

/** Write a document date in the one shape Lexware accepts; see the module doc. */
export function toLexwareDateTime(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  const day = CALENDAR_DAY.exec(trimmed);
  if (day) {
    const offset = berlinMidnightOffset(Number(day[1]), Number(day[2]), Number(day[3]));
    return `${trimmed}T00:00:00.000${offset}`;
  }
  const dt = DATE_TIME.exec(trimmed);
  if (dt) {
    const [, date, hoursMinutes, seconds = "00", fraction = "", zone] = dt;
    return `${date}T${hoursMinutes}:${seconds}.${fraction.padEnd(3, "0").slice(0, 3)}${zone}`;
  }
  return value;
}

/**
 * Normalize every date a sales-document body carries: `voucherDate`, a quotation's
 * `expirationDate`, and `shippingConditions.shippingDate` / `shippingEndDate`. Returns a
 * new body; the input is not modified.
 */
export function normalizeDocumentDates(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...body };
  for (const key of ["voucherDate", "expirationDate"]) {
    if (key in out) out[key] = toLexwareDateTime(out[key]);
  }
  const shipping = out.shippingConditions;
  if (shipping && typeof shipping === "object" && !Array.isArray(shipping)) {
    const s: Record<string, unknown> = { ...(shipping as Record<string, unknown>) };
    for (const key of ["shippingDate", "shippingEndDate"]) {
      if (key in s) s[key] = toLexwareDateTime(s[key]);
    }
    out.shippingConditions = s;
  }
  return out;
}

/** How the date parameters describe this to the model, kept in one place. */
export const DOCUMENT_DATE_FORMAT =
  "a calendar day (yyyy-MM-dd, taken as that day in Germany) or a full ISO date-time; it is sent as " +
  "yyyy-MM-ddTHH:mm:ss.SSS+hh:mm, the only shape Lexware accepts";
