import { beforeEach, describe, expect, it, vi } from "vitest";

// What the bot's PUT and DELETE do for a stay, event or trip another housemate added, with the
// database swapped for a fake that records what's saved and logged.
const state = vi.hoisted(() => ({ row: {} as Record<string, unknown>, inserted: [] as Record<string, unknown>[], updated: [] as Record<string, unknown>[], fail: false, locks: 0 }));

vi.mock("@/db", () => {
  const chain = (result: unknown[]): unknown =>
    new Proxy({}, { get: (_, key) => (key === "then" ? (resolve: (value: unknown) => void) => resolve(result) : () => { if (key === "for") state.locks++; return chain(result); }) });
  const tx = {
    select: () => chain([state.row]),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        state.updated.push(values);
        return chain([{ ...state.row, ...values }]);
      },
    }),
    delete: () => chain([state.row]),
    insert: () => ({
      values: (values: Record<string, unknown>) => {
        if (state.fail) throw new Error("log failed");
        state.inserted.push(values);
        return chain([state.row]);
      },
    }),
  };
  return { db: { select: () => { throw new Error("read outside the transaction"); }, transaction: async (fn: (tx: unknown) => unknown) => fn(tx) } };
});

import { POST as declineApplication } from "./applications/[id]/decline/route";
import { DELETE as deleteEvent, PUT as putEvent } from "./events/[id]/route";
import { DELETE as deleteStay, PUT as putStay } from "./stays/[id]/route";
import { DELETE as deleteTrip, PUT as putTrip } from "./trips/[id]/route";
import { POST as postTrip } from "./trips/route";

const call = (handler: (request: Request, ctx: never) => Promise<Response>, body: unknown) =>
  handler(
    new Request("http://localhost/api/bot/x/5", {
      method: "PUT",
      headers: { authorization: "Bearer test-token", "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "5" }) } as never,
  );

const stay = { id: 5, name: "Tomer Levi", partySize: 1, arrivalDate: "2026-11-30", departureDate: "2026-12-01", status: "approved", addedBy: "Rita", room: null };
const event = { id: 5, title: "Jazz night", date: "2026-12-05", endDate: null, time: null, place: null, link: null, addedBy: "Sam" };
const trip = { id: 5, person: "Rita", leaveDate: "2026-12-20", backDate: "2026-12-27", place: null };

beforeEach(() => {
  process.env.BOT_API_TOKEN = "test-token";
  state.inserted = [];
  state.updated = [];
  state.fail = false;
  state.locks = 0;
});

describe("a stay another housemate added", () => {
  beforeEach(() => void (state.row = stay));

  it("changes through Grovelet for anyone, and logs who", async () => {
    const response = await call(putStay, { person: "Simon", name: "Tomer Levi", departureDate: "2026-12-02" });
    expect(response.status).toBe(200);
    expect((await response.json()).departureDate).toBe("2026-12-02");
    expect(state.inserted).toEqual([
      {
        who: "Simon",
        via: "grovelet",
        kind: "stay",
        targetId: 5,
        action: "change",
        owner: "Rita",
        label: "Tomer's stay, Mon 30 Nov to Wed 2 Dec",
        fields: { departureDate: ["2026-12-01", "2026-12-02"] },
      },
    ]);
  });

  it("reads the stay under a row lock inside the transaction, for a change and a delete", async () => {
    await call(putStay, { person: "Simon", arrivalDate: "2026-11-29" });
    expect(state.locks).toBe(1);
    await call(deleteStay, { person: "Simon" });
    expect(state.locks).toBe(2);
  });

  it("keeps the host unless the body carries one", async () => {
    await call(putStay, { person: "Simon", arrivalDate: "2026-11-29" });
    expect(state.updated[0].addedBy).toBe("Rita");
    await call(putStay, { person: "Simon", addedBy: "Alex" });
    expect(state.updated[1].addedBy).toBe("Alex");
  });

  it("is deleted through Grovelet by anyone, and logs it", async () => {
    expect((await call(deleteStay, { person: "Simon" })).status).toBe(204);
    expect(state.inserted[0]).toMatchObject({ who: "Simon", kind: "stay", action: "delete", fields: {} });
  });

  it("answers 400 without a person, 403 on an application, and changes nothing", async () => {
    expect((await call(putStay, { departureDate: "2026-12-02" })).status).toBe(400);
    expect((await call(putStay, { person: "  " })).status).toBe(400);
    expect((await call(deleteStay, {})).status).toBe(400);
    state.row = { ...stay, addedBy: null };
    expect((await call(putStay, { person: "Simon", departureDate: "2026-12-02" })).status).toBe(403);
    expect((await call(deleteStay, { person: "Simon" })).status).toBe(403);
    expect(state.updated).toEqual([]);
    expect(state.inserted).toEqual([]);
  });

  it("fails the whole save when the log can't be written, so nothing is saved without a log", async () => {
    state.fail = true;
    await expect(call(putStay, { person: "Simon", departureDate: "2026-12-02" })).rejects.toThrow("log failed");
  });
});

describe("an event another housemate added", () => {
  beforeEach(() => void (state.row = event));

  it("changes and deletes through Grovelet for anyone, keeping who added it", async () => {
    const response = await call(putEvent, { person: "Simon", title: "Jazz night", date: "2026-12-06" });
    expect(response.status).toBe(200);
    expect(state.updated[0].addedBy).toBe("Sam");
    expect(state.inserted[0]).toMatchObject({ who: "Simon", kind: "event", action: "change", fields: { date: ["2026-12-05", "2026-12-06"] } });
    expect((await call(deleteEvent, { person: "Simon" })).status).toBe(204);
    expect(state.inserted[1]).toMatchObject({ kind: "event", action: "delete", owner: "Sam" });
    expect(state.locks).toBe(2);
  });

  it("answers 400 without a person", async () => {
    expect((await call(putEvent, { title: "Jazz night", date: "2026-12-06" })).status).toBe(400);
    expect((await call(deleteEvent, {})).status).toBe(400);
    expect(state.updated).toEqual([]);
  });
});

describe("a trip another housemate added", () => {
  beforeEach(() => void (state.row = trip));

  it("changes and deletes through Grovelet for anyone, keeping who's going", async () => {
    const response = await call(putTrip, { person: "Simon", leaveDate: "2026-12-21", backDate: "2026-12-27" });
    expect(response.status).toBe(200);
    expect(state.updated[0].person).toBe("Rita");
    expect(state.inserted[0]).toMatchObject({ who: "Simon", kind: "trip", action: "change", fields: { leaveDate: ["2026-12-20", "2026-12-21"] } });
    expect(state.inserted[0]).toMatchObject({ owner: "Rita" });
    expect(state.locks).toBe(1);
    await call(putTrip, { person: "Simon", traveller: "Alex", leaveDate: "2026-12-21", backDate: "2026-12-27" });
    expect(state.updated[1].person).toBe("Alex");
    expect((await call(deleteTrip, { person: "Simon" })).status).toBe(204);
  });

  it("answers 400 without a person", async () => {
    expect((await call(putTrip, { leaveDate: "2026-12-21", backDate: "2026-12-27" })).status).toBe(400);
    expect((await call(deleteTrip, {})).status).toBe(400);
    expect(state.updated).toEqual([]);
  });
});

describe("adding a trip for another housemate", () => {
  it("logs who asked (by) when it's there, else the person going", async () => {
    const body = { person: "Rita", leaveDate: "2026-12-20", backDate: "2026-12-27" };
    state.row = trip;
    expect((await call(postTrip, { ...body, by: " Simon " })).status).toBe(201);
    expect(state.inserted[1]).toMatchObject({ who: "Simon", kind: "trip", action: "add" });
    expect((await call(postTrip, body)).status).toBe(201);
    expect(state.inserted[3]).toMatchObject({ who: "Rita" });
  });
});

describe("declining a guest application through Grovelet", () => {
  const application = { ...stay, status: "pending", addedBy: null, email: "tomer@example.com" };

  it("declines a pending one, notes who and logs it as off the calendar", async () => {
    state.row = application;
    const response = await call(declineApplication, { person: "Simon" });
    expect(response.status).toBe(200);
    expect(state.updated).toEqual([{ status: "declined" }]);
    expect(state.locks).toBe(1);
    expect(state.inserted).toEqual([
      { applicationId: 5, author: "Simon", body: "Declined through Grovelet." },
      { who: "Simon", via: "grovelet", kind: "stay", targetId: 5, action: "delete", owner: null, label: "Tomer's stay, Mon 30 Nov to Tue 1 Dec", fields: {} },
    ]);
  });

  it("declines nothing that isn't pending, is a housemate's stay, or has nobody named", async () => {
    for (const [row, body, status] of [
      [{ ...application, status: "approved" }, { person: "Simon" }, 409],
      [{ ...application, status: "pending", addedBy: "Rita" }, { person: "Simon" }, 409],
      [application, {}, 400],
    ] as const) {
      state.row = row;
      expect((await call(declineApplication, body)).status).toBe(status);
    }
    expect(state.updated).toEqual([]);
    expect(state.inserted).toEqual([]);
  });
});
