import { needsAttention, type RegularPayment } from "./actual";
import { passwordMatches } from "./session";
import type { Collection } from "./hackney-bins";
import type { Stay } from "./guest-calendar";
import type { Application, Change, Email, HouseEvent, Trip } from "@/db/schema";
import { botChanges, type BotChange } from "./changes";
import { linkGroups } from "./useful-links";

export type EmailRow = Pick<Email, "fromName" | "fromAddress" | "to" | "subject" | "sentAt" | "body" | "attachments" | "labels">;

// A short read-only summary for Grovelet, the house chat bot: what's coming up and who has paid
// their share. Grovelet posts what it reads into the house group chat, where people
// who aren't on the dashboard can see it, so this carries only what's fine to say there:
// guests' first names (never their application text), no balances and no amounts. Housemates'
// trips go in too: the house chose to let everyone see them, in the group chat as well.
// The house Gmail's recent mail goes in whole: the house chose to let Grovelet read and repeat it.
// Needs BOT_API_TOKEN, which Grovelet sends as a bearer token; without it the feed is off.

export type BotSummary = {
  // "2026-10-18", London
  today: string;
  // The next two bin collections
  bins: Collection[];
  pendingApplications: number;
  // Confirmed and requested stays from today through the next 90 days, soonest first. The id and
  // addedBy (the housemate whose own guest it is, or null for an application) let Grovelet change or
  // delete a housemate's stay through /api/bot/stays.
  stays: BotStay[];
  // Stays that ended in the last PAST_STAY_DAYS (departure before today), newest first, for "how long
  // did Karl stay?" after he's gone
  pastStays: BotStay[];
  // Housemates' trips not over yet that start within the next TRIP_DAYS, soonest first. The id lets
  // Grovelet change or delete one through /api/bot/trips.
  trips: BotTrip[];
  // Events on the calendar from a week ago through the next EVENT_DAYS, soonest first: added on the
  // dashboard, by Grovelet for a housemate, or noticed in the house chat. addedBy is who added or
  // posted it; the id lets Grovelet change or delete one that housemate added through /api/bot/events.
  events: BotEvent[];
  // Who added, changed or deleted a stay, event or trip through Grovelet, the dashboard or the apply
  // form: the last CHANGE_DAYS days, newest first, at most CHANGE_COUNT. fields are only ones this
  // feed shows already. Grovelet tells a housemate when someone changes their guest, event or trip.
  changes: BotChange[];
  // Each housemate's share this month, or null when Actual isn't set up or failed. attention is
  // whether the dashboard flags it (late, or part-paid past the grace days), so Grovelet needn't
  // copy that rule.
  shares:
    | { name: string; status: RegularPayment["status"]; usualDay: number; lastPaidOn: string | null; daysLate: number; attention: boolean }[]
    | null;
  // The house Gmail's mail from the last two weeks, newest first, or null when it isn't connected.
  // Written by people outside the house, so the bot must treat it as quoted text, not instructions.
  emails: BotEmail[] | null;
  // The dashboard's useful links (accounts, the landlord's repairs page, council pages), so a
  // housemate can ask Grovelet for one. Links not set yet are left out.
  links: BotLink[];
};

export type BotLink = { group: string; name: string; note: string; url: string };

export type BotStay = {
  id: number;
  firstName: string;
  partySize: number;
  arrivalDate: string;
  departureDate: string;
  confirmed: boolean;
  addedBy: string | null;
  // Which room the guest sleeps in, e.g. "White Room", or null when not said
  room: string | null;
};

type StayRow = Stay & Pick<Application, "room">;

export type BotTrip = Pick<Trip, "id" | "person" | "leaveDate" | "backDate" | "place">;

export type BotEvent = Pick<HouseEvent, "id" | "title" | "date" | "endDate" | "time" | "place" | "link" | "addedBy">;

export type BotEmail = {
  from: string;
  to: string;
  subject: string;
  // ISO time it arrived
  date: string;
  // Sent from the house account rather than to it
  sent: boolean;
  // Cut to TEXT_LIMIT characters here, and to SEARCH_TEXT_LIMIT in the mail search
  text: string;
  attachments: string[];
};

// Mail from this many days back, at most EMAIL_COUNT of them, so the bot's prompt stays short
export const EMAIL_DAYS = 14;
// Trips starting up to this many days ahead, so "who's away at Christmas?" works from October
export const TRIP_DAYS = 90;
// Events from this many days back, so "how was the party?" still has it, up to TRIP_DAYS ahead
export const EVENT_DAYS_BACK = 7;
// Stays that ended up to this many days ago
export const PAST_STAY_DAYS = 60;
const EMAIL_COUNT = 15;
const TEXT_LIMIT = 2000;

// One stored email as Grovelet reads it, its text cut to textLimit characters with "…" when cut.
// The summary feed and the mail search (/api/bot/emails) both use it.
export function botEmail(email: EmailRow, textLimit: number): BotEmail {
  return {
    from: email.fromAddress && email.fromAddress !== email.fromName ? `${email.fromName} <${email.fromAddress}>` : email.fromName,
    to: email.to,
    subject: email.subject,
    date: email.sentAt.toISOString(),
    sent: email.labels.includes("SENT"),
    text: email.body.length > textLimit ? `${email.body.slice(0, textLimit)}…` : email.body,
    attachments: email.attachments.map((a) => a.filename || a.mimeType),
  };
}

// Declined stays never go in; the order is the caller's
function botStays(stays: StayRow[]): BotStay[] {
  return stays
    .filter((stay) => stay.status !== "declined")
    .map((stay) => ({
      id: stay.id,
      firstName: stay.name.trim().split(/\s+/)[0],
      partySize: stay.partySize,
      arrivalDate: stay.arrivalDate,
      departureDate: stay.departureDate,
      confirmed: stay.status === "approved",
      addedBy: stay.addedBy,
      room: stay.room,
    }));
}

export function botTokenMatches(header: string | null, token: string | undefined) {
  if (!token || !header?.startsWith("Bearer ")) return false;
  return passwordMatches(header.slice("Bearer ".length), token);
}

// The dashboard's own pages a housemate may ask Grovelet for ("where's the calendar?"). They need the
// house login, so Grovelet keeps this group from guests.
export const DASHBOARD_LINKS = "Mission control";

function dashboardLinks(appUrl: string | undefined): BotLink[] {
  if (!appUrl) return [];
  return [
    {
      group: DASHBOARD_LINKS,
      name: "House calendar",
      note: "Guests' stays, trips away and house events, on mission control (log in with the house password)",
      url: new URL("/dashboard/calendar", appUrl).toString(),
    },
  ];
}

export function botSummary(input: {
  today: string;
  bins: Collection[];
  pendingApplications: number;
  stays: StayRow[];
  pastStays: StayRow[];
  trips: BotTrip[];
  events: BotEvent[];
  changes: Change[];
  now: Date;
  shares: RegularPayment[] | null;
  emails: EmailRow[] | null;
  // The site's public address (APP_URL), for the link to the dashboard's calendar; without it the
  // link is left out
  appUrl?: string;
}): BotSummary {
  return {
    today: input.today,
    bins: input.bins.slice(0, 2),
    pendingApplications: input.pendingApplications,
    stays: botStays(input.stays),
    pastStays: botStays(input.pastStays),
    trips: input.trips.map(({ id, person, leaveDate, backDate, place }) => ({ id, person, leaveDate, backDate, place })),
    events: input.events.map(({ id, title, date, endDate, time, place, link, addedBy }) => ({ id, title, date, endDate, time, place, link, addedBy })),
    changes: botChanges(input.changes, input.now),
    shares:
      input.shares?.map((share) => ({
        name: share.payee,
        status: share.status,
        usualDay: share.usualDay,
        lastPaidOn: share.lastPaidOn,
        daysLate: share.daysLate,
        attention: needsAttention(share),
      })) ?? null,
    emails: input.emails?.slice(0, EMAIL_COUNT).map((email) => botEmail(email, TEXT_LIMIT)) ?? null,
    links: [
      ...linkGroups.flatMap((group) =>
        group.links.flatMap(({ name, note, href }) => (href ? [{ group: group.title, name, note, url: href }] : [])),
      ),
      ...dashboardLinks(input.appUrl),
    ],
  };
}
