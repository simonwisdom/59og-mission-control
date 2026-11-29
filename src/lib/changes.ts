import type { Application, Change, HouseEvent, Trip } from "@/db/schema";

// The log of who changed what on stays, events and trips. This file is the pure part: which fields
// are logged, how a change is worded, and the shape Grovelet's feed gives. change-log.ts writes rows.

export type ChangeVia = "grovelet" | "dashboard" | "form";
export type ChangeKind = "stay" | "event" | "trip";
export type ChangeAction = "add" | "change" | "delete";
export type ChangeFields = Record<string, [unknown, unknown]>;

// Only fields the feed already shows are logged, and guests go by first name: no email, phone or
// application text ever reaches the log, so the feed and History can't leak them
const FIELDS: Record<ChangeKind, readonly string[]> = {
  stay: ["firstName", "partySize", "arrivalDate", "departureDate", "confirmed", "addedBy", "room"],
  event: ["title", "date", "endDate", "time", "place", "link", "addedBy"],
  trip: ["person", "leaveDate", "backDate", "place"],
};

type StayLike = Pick<Application, "name" | "partySize" | "arrivalDate" | "departureDate" | "status" | "addedBy" | "room">;

const firstName = (name: string) => name.trim().split(/\s+/)[0];

// A stay as the feed shows it
export function stayView(stay: StayLike) {
  return {
    firstName: firstName(stay.name),
    partySize: stay.partySize,
    arrivalDate: stay.arrivalDate,
    departureDate: stay.departureDate,
    confirmed: stay.status === "approved",
    addedBy: stay.addedBy,
    room: stay.room,
  };
}

// Declined stays aren't in the feed, so a change to one isn't logged either
export const stayShown = (stay: Pick<Application, "status">) => stay.status !== "declined";

type Described = { kind: ChangeKind; label: string; fields: ChangeFields; owner: string | null };

export function stayChange(before: StayLike | null, after: StayLike | null): Described {
  const shape = (stay: StayLike | null) => (stay ? stayView(stay) : null);
  const row = (after ?? before)!;
  return { kind: "stay", label: stayLabel(row), fields: diffFields("stay", shape(before), shape(after)), owner: row.addedBy };
}

export function eventChange(before: HouseEvent | null, after: HouseEvent | null): Described {
  const row = (after ?? before)!;
  return { kind: "event", label: eventLabel(row), fields: diffFields("event", before, after), owner: row.addedBy };
}

export function tripChange(before: Trip | null, after: Trip | null): Described {
  const row = (after ?? before)!;
  return { kind: "trip", label: tripLabel(row), fields: diffFields("trip", before, after), owner: row.person };
}

// {field: [before, after]} for the logged fields that differ. An add or a delete has no fields:
// its label says what it was.
export function diffFields(kind: ChangeKind, before: object | null, after: object | null): ChangeFields {
  if (!before || !after) return {};
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const out: ChangeFields = {};
  for (const field of FIELDS[kind]) {
    if ((b[field] ?? null) !== (a[field] ?? null)) out[field] = [b[field] ?? null, a[field] ?? null];
  }
  return out;
}

// "Mon 30 Nov"
const dateParts = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export function shortDate(value: string) {
  const parts = Object.fromEntries(dateParts.formatToParts(new Date(`${value}T00:00:00Z`)).map((p) => [p.type, p.value]));
  return `${parts.weekday} ${parts.day} ${parts.month}`;
}

function range(from: string, to: string | null) {
  return to && to !== from ? `${shortDate(from)} to ${shortDate(to)}` : shortDate(from);
}

// "Tomer's stay, Mon 30 Nov to Tue 1 Dec"
export const stayLabel = (stay: StayLike) => `${firstName(stay.name)}'s stay, ${range(stay.arrivalDate, stay.departureDate)}`;
// "Jazz night, Fri 5 Dec"
export const eventLabel = (event: Pick<HouseEvent, "title" | "date" | "endDate">) => `${event.title}, ${range(event.date, event.endDate)}`;
// "Rita's trip, Mon 30 Nov to Tue 1 Dec"
export const tripLabel = (trip: Pick<Trip, "person" | "leaveDate" | "backDate">) => `${trip.person}'s trip, ${range(trip.leaveDate, trip.backDate)}`;

// One change as Grovelet's feed gives it, newest first as the caller orders them. Fields outside
// the logged list are dropped again here, whatever a row holds.
export type BotChange = {
  // The log row's id, increasing: Grovelet remembers the last one it has dealt with
  changeId: number;
  at: string;
  who: string | null;
  // Whose stay, event or trip it was (addedBy or person), null for an application
  owner: string | null;
  via: ChangeVia;
  kind: ChangeKind;
  id: number;
  action: ChangeAction;
  label: string;
  fields: ChangeFields;
};

export function botChange(row: Pick<Change, "id" | "at" | "who" | "owner" | "via" | "kind" | "targetId" | "action" | "label" | "fields">): BotChange | null {
  const kind = row.kind as ChangeKind;
  if (!(kind in FIELDS)) return null;
  const allowed = FIELDS[kind];
  const fields = Object.fromEntries(Object.entries(row.fields ?? {}).filter(([field]) => allowed.includes(field)));
  return {
    changeId: row.id,
    at: row.at.toISOString(),
    who: row.who,
    owner: row.owner,
    via: row.via as ChangeVia,
    kind,
    id: row.targetId,
    action: row.action as ChangeAction,
    label: row.label,
    fields,
  };
}

// The feed carries the last 30 days, at most 60
export const CHANGE_DAYS = 30;
export const CHANGE_COUNT = 60;

export function botChanges(rows: Parameters<typeof botChange>[0][], now: Date): BotChange[] {
  const since = now.getTime() - CHANGE_DAYS * 86_400_000;
  return rows
    .filter((row) => row.at.getTime() >= since)
    .sort((a, b) => b.at.getTime() - a.at.getTime() || b.id - a.id)
    .flatMap((row) => botChange(row) ?? [])
    .slice(0, CHANGE_COUNT);
}

// ---- History on the dashboard's edit forms ----

const VIA_WORDS: Record<ChangeVia, string> = { grovelet: " via Grovelet", dashboard: " on the dashboard", form: " through the apply form" };
const FIELD_WORDS: Record<string, string> = {
  firstName: "name",
  partySize: "party size",
  addedBy: "host",
  arrivalDate: "arrives",
  departureDate: "leaves",
  date: "day",
  endDate: "last day",
  leaveDate: "leaves",
  backDate: "back",
  person: "who",
};
const DATE_FIELDS = ["arrivalDate", "departureDate", "date", "endDate", "leaveDate", "backDate"];
const PAIRS = [
  ["arrivalDate", "departureDate"],
  ["leaveDate", "backDate"],
] as const;

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });

function show(field: string, value: unknown) {
  if (value === null || value === undefined || value === "") return "none";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (DATE_FIELDS.includes(field) && typeof value === "string") return shortDate(value);
  return String(value);
}

// "dates Mon 30 Nov to Tue 1 Dec → Wed 2 Dec to Thu 3 Dec", "room: none → White Room"
export function describeFields(fields: ChangeFields): string[] {
  const parts: string[] = [];
  const done = new Set<string>();
  for (const [first, second] of PAIRS) {
    if (fields[first] && fields[second]) {
      parts.push(
        `dates ${show(first, fields[first][0])} to ${show(second, fields[second][0])} → ${show(first, fields[first][1])} to ${show(second, fields[second][1])}`,
      );
      done.add(first).add(second);
    }
  }
  for (const [field, [before, after]] of Object.entries(fields)) {
    if (!done.has(field)) parts.push(`${FIELD_WORDS[field] ?? field}${DATE_FIELDS.includes(field) ? " " : ": "}${show(field, before)} → ${show(field, after)}`);
  }
  return parts;
}

// "Simon via Grovelet, 29 Nov: leaves Tue 1 Dec → Wed 2 Dec"
export function describeChange(change: Pick<Change, "at" | "who" | "via" | "action" | "fields">): string {
  const who = change.who ?? "Someone";
  const head = `${who}${VIA_WORDS[change.via as ChangeVia] ?? ""}, ${day.format(change.at)}`;
  if (change.action === "add") return `${head}: added`;
  if (change.action === "delete") return `${head}: deleted`;
  const what = describeFields(change.fields ?? {});
  return `${head}: ${what.length ? what.join("; ") : "saved"}`;
}

// What the bot's PUT or DELETE needs: any housemate may change any stay, event or trip, but Grovelet
// must say which one is asking, so the log can name them
export function botPerson(body: unknown): string {
  const person = body && typeof body === "object" && "person" in body ? (body as { person: unknown }).person : null;
  return typeof person === "string" ? person.trim().slice(0, 40) : "";
}

// Who asked, when a trip is added for someone else: the optional "by" in the body
export function botBy(body: unknown): string {
  const by = body && typeof body === "object" && "by" in body ? (body as { by: unknown }).by : null;
  return typeof by === "string" ? by.trim().slice(0, 40) : "";
}
