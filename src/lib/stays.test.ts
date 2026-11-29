import { describe, expect, it } from "vitest";
import { botStayRefusal, parseStay, stayRow } from "./stays";

describe("parseStay", () => {
  it("accepts a stay and reads the party size from a form's text", () => {
    expect(parseStay({ addedBy: " Rita ", name: " Sam Okafor ", partySize: "2", arrivalDate: "2026-11-07", departureDate: "2026-11-09" })).toEqual({
      success: true,
      data: { addedBy: "Rita", name: "Sam Okafor", partySize: 2, arrivalDate: "2026-11-07", departureDate: "2026-11-09", room: null },
      confirmed: true,
    });
  });

  it("reads confirmed apart from the stay, true unless it's false, and only as true or false", () => {
    const stay = { addedBy: "Rita", name: "Sam", partySize: 1, arrivalDate: "2026-11-07", departureDate: "2026-11-09" };
    const data = { addedBy: "Rita", name: "Sam", partySize: 1, arrivalDate: "2026-11-07", departureDate: "2026-11-09", room: null };
    expect(parseStay({ ...stay, confirmed: false })).toEqual({ success: true, data, confirmed: false });
    expect(parseStay({ ...stay, confirmed: true })).toEqual({ success: true, data, confirmed: true });
    expect(parseStay(stay)).toEqual({ success: true, data, confirmed: true });
    expect(parseStay({ ...stay, confirmed: null })).toEqual({ success: true, data, confirmed: true });
    for (const confirmed of ["false", 0, "no", {}]) {
      expect(parseStay({ ...stay, confirmed })).toEqual({ success: false, errors: { confirmed: "Say true or false for confirmed" } });
    }
  });

  it("says what's wrong with each field", () => {
    expect(parseStay({ addedBy: "", name: "", partySize: 0, arrivalDate: "7 Nov" })).toEqual({
      success: false,
      errors: {
        addedBy: "Say whose guest it is",
        name: "Say who's coming",
        partySize: "At least 1 person",
        arrivalDate: "Choose the day they arrive",
        departureDate: "Choose the day they leave",
      },
    });
  });

  it("turns away leaving before arriving, or more than a year away", () => {
    const stay = { addedBy: "Rita", name: "Sam", partySize: 1 };
    expect(parseStay({ ...stay, arrivalDate: "2026-11-09", departureDate: "2026-11-07" })).toEqual({
      success: false,
      errors: { departureDate: "Leaving must be on or after arriving" },
    });
    expect(parseStay({ ...stay, arrivalDate: "2026-11-07", departureDate: "2027-12-01" })).toEqual({
      success: false,
      errors: { departureDate: "That's over a year away; check the year" },
    });
  });

  it("keeps the room trimmed, takes blank or null as not said, and turns away a long one", () => {
    const stay = { addedBy: "Rita", name: "Sam", partySize: 1, arrivalDate: "2026-11-07", departureDate: "2026-11-09" };
    const roomOf = (room: unknown) => {
      const parsed = parseStay({ ...stay, room });
      return parsed.success ? parsed.data.room : parsed.errors;
    };
    expect(roomOf(" White Room ")).toBe("White Room");
    expect(roomOf("")).toBeNull();
    expect(roomOf("  ")).toBeNull();
    expect(roomOf(null)).toBeNull();
    expect(roomOf(undefined)).toBeNull();
    expect(roomOf("x".repeat(40))).toBe("x".repeat(40));
    expect(roomOf("x".repeat(41))).toEqual({ room: "Keep the room under 40 characters" });
    expect(roomOf(3)).toEqual({ room: "Say the room as text" });
  });
});

describe("botStayRefusal", () => {
  it("lets Grovelet change any housemate's stay, whoever's guest it is", () => {
    expect(botStayRefusal({ addedBy: "Simon" })).toBeNull();
  });

  it("refuses an application", () => {
    expect(botStayRefusal({ addedBy: null })).toMatch(/application/);
  });
});

describe("stayRow", () => {
  it("saves a housemate's stay as confirmed, with no application text", () => {
    expect(stayRow({ addedBy: "Rita", name: "Sam", partySize: 1, arrivalDate: "2026-11-07", departureDate: "2026-11-09", room: null })).toEqual({
      addedBy: "Rita",
      name: "Sam",
      partySize: 1,
      arrivalDate: "2026-11-07",
      departureDate: "2026-11-09",
      room: null,
      status: "approved",
      agreedToRules: false,
      email: null,
      about: null,
    });
  });

  it("saves one not confirmed yet as pending, otherwise the same", () => {
    const stay = { addedBy: "Rita", name: "Sam", partySize: 1, arrivalDate: "2026-11-07", departureDate: "2026-11-09", room: null };
    expect(stayRow(stay, false)).toEqual({ ...stayRow(stay), status: "pending" });
    expect(stayRow(stay, true).status).toBe("approved");
  });
});
