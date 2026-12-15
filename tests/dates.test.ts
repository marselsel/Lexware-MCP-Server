import { describe, expect, it } from "vitest";
import { berlinMidnightOffset, normalizeDocumentDates, toLexwareDateTime } from "../src/tools/dates.js";

describe("berlinMidnightOffset", () => {
  it("is +01:00 in winter and +02:00 in summer", () => {
    expect(berlinMidnightOffset(2026, 12, 15)).toBe("+01:00");
    expect(berlinMidnightOffset(2026, 7, 6)).toBe("+02:00");
  });

  // The clocks change at 01:00 UTC, i.e. after local midnight, on both switch days, so
  // midnight still has the offset of the day before.
  it("gives midnight of the March switch day the winter offset", () => {
    expect(berlinMidnightOffset(2026, 3, 29)).toBe("+01:00");
    expect(berlinMidnightOffset(2026, 3, 30)).toBe("+02:00");
  });

  it("gives midnight of the October switch day the summer offset", () => {
    expect(berlinMidnightOffset(2026, 10, 25)).toBe("+02:00");
    expect(berlinMidnightOffset(2026, 10, 26)).toBe("+01:00");
  });
});

describe("toLexwareDateTime", () => {
  it("turns a calendar day into midnight in Germany, in Lexware's one accepted shape", () => {
    expect(toLexwareDateTime("2026-12-15")).toBe("2026-12-15T00:00:00.000+01:00");
    expect(toLexwareDateTime("2026-07-06")).toBe("2026-07-06T00:00:00.000+02:00");
    expect(toLexwareDateTime(" 2026-07-06 ")).toBe("2026-07-06T00:00:00.000+02:00");
  });

  it("leaves a value already in that shape unchanged", () => {
    expect(toLexwareDateTime("2026-06-01T00:00:00.000+02:00")).toBe("2026-06-01T00:00:00.000+02:00");
    expect(toLexwareDateTime("2026-06-01T10:30:00.000Z")).toBe("2026-06-01T10:30:00.000Z");
  });

  it("pads or cuts the near-misses to three fraction digits", () => {
    expect(toLexwareDateTime("2026-06-01T10:30:00+02:00")).toBe("2026-06-01T10:30:00.000+02:00");
    expect(toLexwareDateTime("2026-06-01T10:30+02:00")).toBe("2026-06-01T10:30:00.000+02:00");
    expect(toLexwareDateTime("2026-06-01T10:30:15.5Z")).toBe("2026-06-01T10:30:15.500Z");
    expect(toLexwareDateTime("2026-06-01T10:30:15.123456Z")).toBe("2026-06-01T10:30:15.123Z");
  });

  it("passes anything else through for Lexware to judge", () => {
    // No offset: which day it is depends on a zone the caller did not name.
    expect(toLexwareDateTime("2026-06-01T10:30:00")).toBe("2026-06-01T10:30:00");
    expect(toLexwareDateTime("15.12.2026")).toBe("15.12.2026");
    expect(toLexwareDateTime(undefined)).toBeUndefined();
    expect(toLexwareDateTime(42)).toBe(42);
  });
});

describe("normalizeDocumentDates", () => {
  it("normalizes voucherDate, expirationDate and both shipping dates without touching the rest", () => {
    const body = {
      voucherDate: "2026-12-15",
      expirationDate: "2027-01-15",
      shippingConditions: { shippingType: "serviceperiod", shippingDate: "2026-12-01", shippingEndDate: "2026-12-31" },
      title: "Rechnung",
    };
    expect(normalizeDocumentDates(body)).toEqual({
      voucherDate: "2026-12-15T00:00:00.000+01:00",
      expirationDate: "2027-01-15T00:00:00.000+01:00",
      shippingConditions: {
        shippingType: "serviceperiod",
        shippingDate: "2026-12-01T00:00:00.000+01:00",
        shippingEndDate: "2026-12-31T00:00:00.000+01:00",
      },
      title: "Rechnung",
    });
    expect(body.voucherDate).toBe("2026-12-15"); // the input is not modified
  });

  it("adds no keys the body did not have", () => {
    expect(normalizeDocumentDates({ shippingConditions: { shippingType: "none" } })).toEqual({
      shippingConditions: { shippingType: "none" },
    });
  });
});
