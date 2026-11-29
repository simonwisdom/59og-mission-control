import { describe, expect, it } from "vitest";
import { botChanges, botPerson, describeChange, diffFields, eventChange, shortDate, stayChange, tripChange } from "./changes";

const stay = { name: "Tomer Levi", partySize: 1, arrivalDate: "2026-11-30", departureDate: "2026-12-01", status: "approved" as const, addedBy: "Rita", room: null };

describe("stayChange", () => {
  it("labels a stay by first name and dates, and lists only the fields that changed", () => {
    const change = stayChange(stay, { ...stay, departureDate: "2026-12-02", room: "White Room" });
    expect(change.label).toBe("Tomer's stay, Mon 30 Nov to Wed 2 Dec");
    expect(change.fields).toEqual({ departureDate: ["2026-12-01", "2026-12-02"], room: [null, "White Room"] });
  });

  it("logs confirmed as true or false and the guest by first name only", () => {
    expect(stayChange({ ...stay, status: "pending" }, stay).fields).toEqual({ confirmed: [false, true] });
    expect(stayChange(stay, { ...stay, name: "Tomer Cohen" }).fields).toEqual({});
    expect(stayChange(stay, { ...stay, name: "Tom Levi" }).fields).toEqual({ firstName: ["Tomer", "Tom"] });
  });

  it("has no fields for an add or a delete: the label says what it was", () => {
    expect(stayChange(null, stay)).toEqual({ kind: "stay", label: "Tomer's stay, Mon 30 Nov to Tue 1 Dec", fields: {}, owner: "Rita" });
    expect(stayChange(stay, null).fields).toEqual({});
  });

  it("never carries an application's email or text", () => {
    const application: typeof stay = { ...stay, email: "t@example.com", about: "long text", connection: "x" } as typeof stay;
    const changed = stayChange(application, { ...application, email: "other@example.com", about: "more" } as typeof stay);
    expect(changed.fields).toEqual({});
  });
});

describe("eventChange and tripChange", () => {
  const event = { id: 3, title: "Jazz night", date: "2026-12-05", endDate: null, time: "8pm", place: null, link: null, addedBy: "Sam", createdAt: new Date(), updatedAt: new Date(), updatedBy: null };
  const trip = { id: 4, person: "Rita", leaveDate: "2026-12-20", backDate: "2026-12-27", place: "Lisbon", createdAt: new Date(), updatedAt: new Date(), updatedBy: null };

  it("logs an event's visible fields, not who saved it or when", () => {
    const change = eventChange(event, { ...event, time: "9pm", updatedBy: "Grovelet", updatedAt: new Date(1) });
    expect(change).toEqual({ kind: "event", label: "Jazz night, Sat 5 Dec", fields: { time: ["8pm", "9pm"] }, owner: "Sam" });
  });

  it("labels a trip by who and when", () => {
    expect(tripChange(trip, { ...trip, place: null }).fields).toEqual({ place: ["Lisbon", null] });
    expect(tripChange(trip, null).owner).toBe("Rita");
    expect(tripChange(trip, null).label).toBe("Rita's trip, Sun 20 Dec to Sun 27 Dec");
  });
});

describe("owner", () => {
  it("is whose it was: a deleted stay keeps its host, a change takes the host after it, an application has none", () => {
    expect(stayChange(stay, null).owner).toBe("Rita");
    expect(stayChange(stay, { ...stay, addedBy: "Alex" }).owner).toBe("Alex");
    expect(stayChange({ ...stay, addedBy: null }, { ...stay, addedBy: null, status: "pending" }).owner).toBeNull();
  });
});

describe("diffFields", () => {
  it("treats missing and null as the same", () => {
    expect(diffFields("trip", { place: null }, {})).toEqual({});
  });
});

describe("botChanges", () => {
  const now = new Date("2026-11-29T12:00:00Z");
  const row = (id: number, daysAgo: number, extra = {}) => ({
    id: 100 + id,
    owner: "Rita" as string | null,
    at: new Date(now.getTime() - daysAgo * 86_400_000),
    who: "Simon",
    via: "grovelet",
    kind: "stay",
    targetId: id,
    action: "change",
    label: "Tomer's stay, Mon 30 Nov to Tue 1 Dec",
    fields: { departureDate: ["2026-12-01", "2026-12-02"] } as Record<string, [unknown, unknown]>,
    ...extra,
  });

  it("gives the contract's shape, newest first", () => {
    const [newest, older] = botChanges([row(1, 2), row(2, 1)], now);
    expect(newest).toEqual({
      changeId: 102,
      owner: "Rita",
      at: "2026-11-28T12:00:00.000Z",
      who: "Simon",
      via: "grovelet",
      kind: "stay",
      id: 2,
      action: "change",
      label: "Tomer's stay, Mon 30 Nov to Tue 1 Dec",
      fields: { departureDate: ["2026-12-01", "2026-12-02"] },
    });
    expect(older.id).toBe(1);
  });

  it("keeps the last 30 days and at most 60", () => {
    expect(botChanges([row(1, 29), row(2, 31)], now).map((c) => c.id)).toEqual([1]);
    const many = Array.from({ length: 70 }, (_, i) => row(i, 0.001 * (i + 1)));
    expect(botChanges(many, now)).toHaveLength(60);
  });

  it("leaves out a field the feed doesn't show, and keeps a null who", () => {
    const [change] = botChanges([row(1, 1, { who: null, fields: { email: ["a@b.c", "d@e.f"], room: [null, "White Room"] } })], now);
    expect(change.who).toBeNull();
    expect(change.changeId).toBe(101);
    expect(change.fields).toEqual({ room: [null, "White Room"] });
  });

  it("drops a row of a kind it doesn't know", () => {
    expect(botChanges([row(1, 1, { kind: "memory" })], now)).toEqual([]);
  });
});

describe("describeChange", () => {
  const at = new Date("2026-11-29T10:00:00Z");

  it("says who, through what, when and what changed", () => {
    expect(describeChange({ at, who: "Simon", via: "grovelet", action: "change", fields: { departureDate: ["2026-12-01", "2026-12-02"] } })).toBe(
      "Simon via Grovelet, 29 Nov: leaves Tue 1 Dec → Wed 2 Dec",
    );
  });

  it("joins both dates when both changed, and words the other fields", () => {
    const fields = { arrivalDate: ["2026-11-30", "2026-12-01"], departureDate: ["2026-12-01", "2026-12-03"], room: [null, "White Room"], confirmed: [false, true] } as Record<string, [unknown, unknown]>;
    expect(describeChange({ at, who: null, via: "dashboard", action: "change", fields })).toBe(
      "Someone on the dashboard, 29 Nov: dates Mon 30 Nov to Tue 1 Dec → Tue 1 Dec to Thu 3 Dec; room: none → White Room; confirmed: no → yes",
    );
  });

  it("says added and deleted", () => {
    expect(describeChange({ at, who: "Alex", via: "form", action: "add", fields: {} })).toBe("Alex through the apply form, 29 Nov: added");
    expect(describeChange({ at, who: "Alex", via: "grovelet", action: "delete", fields: {} })).toBe("Alex via Grovelet, 29 Nov: deleted");
  });
});

describe("botPerson", () => {
  it("is the trimmed name, or empty when missing or not text", () => {
    expect(botPerson({ person: " Simon " })).toBe("Simon");
    expect(botPerson({})).toBe("");
    expect(botPerson({ person: 3 })).toBe("");
    expect(botPerson(null)).toBe("");
  });
});

describe("shortDate", () => {
  it("gives the weekday, day and month", () => {
    expect(shortDate("2026-11-30")).toBe("Mon 30 Nov");
  });
});
