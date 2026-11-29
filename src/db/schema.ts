import {
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const applicationStatus = pgEnum("application_status", [
  "pending",
  "approved",
  "declined",
]);

export const applications = pgTable("applications", {
  id: serial("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  status: applicationStatus("status").default("pending").notNull(),

  name: text("name").notNull(),
  // Null on a stay a housemate added for their own guest (addedBy); the apply form requires it
  email: text("email"),

  arrivalDate: date("arrival_date").notNull(),
  departureDate: date("departure_date").notNull(),
  partySize: integer("party_size").notNull(),

  // Null on a stay a housemate added, like email
  about: text("about"),
  connection: text("connection"),
  // What they'd like to contribute while staying, e.g. cooking a dinner. Nullable
  // because applications from before this question was asked don't have it.
  offering: text("offering"),
  // Dietary needs, allergies, pets, accessibility, etc.
  anythingElse: text("anything_else"),
  agreedToRules: boolean("agreed_to_rules").notNull(),
  // The housemate who put this stay on the calendar for their own guest, from the dashboard or
  // through Grovelet; null for an application from the apply form. These stays are approved from
  // the start and stay off the applications list.
  addedBy: text("added_by"),
  // Which room the guest sleeps in, e.g. "White Room", as the housemates call it; null when not said
  room: text("room"),
});

export const notes = pgTable("notes", {
  id: serial("id").primaryKey(),
  applicationId: integer("application_id")
    .notNull()
    .references(() => applications.id, { onDelete: "cascade" }),
  author: text("author").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// Personal login links, one per housemate's set of devices. Only a hash of each link's key is
// stored. Deleting a row turns the link off and logs out every device that used it.
export const loginLinks = pgTable("login_links", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  // Updated when the link is opened and when its session is renewed, at most daily
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
});

// Pages housemates write in the dashboard, e.g. the room listing. A published page can be read
// by anyone with its link at /p/<slug>; a draft only by housemates.
export const pages = pgTable("pages", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  // Markdown
  body: text("body").default("").notNull(),
  published: boolean("published").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  // The login link's name, or null after a password login, which doesn't say who it was
  updatedBy: text("updated_by"),
});

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

// Photos added to a page, kept in the database so there's no separate file store to run.
// The editor shrinks them in the browser before upload.
export const pageImages = pgTable("page_images", {
  id: serial("id").primaryKey(),
  pageId: integer("page_id")
    .notNull()
    .references(() => pages.id, { onDelete: "cascade" }),
  contentType: text("content_type").notNull(),
  data: bytea("data").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// The house's shared Gmail account, connected from the dashboard with read-only access. One row at
// most. The refresh token lets the server read the mailbox, so disconnecting deletes the row.
export const houseMailbox = pgTable("house_mailbox", {
  id: serial("id").primaryKey(),
  address: text("address").notNull(),
  refreshToken: text("refresh_token").notNull(),
  // Where the next sync starts: Gmail's history id once the first 30 days are in. While those are
  // still coming in, the page of the message list to fetch next and the history id from before it.
  historyId: text("history_id"),
  backfillPageToken: text("backfill_page_token"),
  backfillHistoryId: text("backfill_history_id"),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastError: text("last_error"),
  connectedAt: timestamp("connected_at", { withTimezone: true }).defaultNow().notNull(),
  // The login link's name, or null after a password login
  connectedBy: text("connected_by"),
});

// Mail from the house Gmail. Everything here was written by someone outside the house, so it's shown
// as plain text only and handed to Grovelet as quoted data, never as instructions.
export const emails = pgTable("emails", {
  id: serial("id").primaryKey(),
  gmailId: text("gmail_id").notNull().unique(),
  threadId: text("thread_id").notNull(),
  fromName: text("from_name").notNull(),
  fromAddress: text("from_address").notNull(),
  // Everyone it was sent to, as "Name <address>, …"
  to: text("to").notNull(),
  subject: text("subject").notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
  // Plain text: the text part, or the HTML part with its tags taken out
  body: text("body").notNull(),
  attachments: jsonb("attachments").$type<{ filename: string; mimeType: string; size: number }[]>().notNull(),
  // Gmail's labels, e.g. INBOX, UNREAD, SENT
  labels: text("labels").array().notNull(),
  // Deleted in Gmail. The row stays, out of every list.
  deleted: boolean("deleted").default(false).notNull(),
  // The whole message as Gmail gave it (RFC 822), so the fields above can be worked out again later.
  // Null when it's over RAW_LIMIT, which only big attachments reach.
  raw: bytea("raw"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// Housemates' trips away, on the calendar beside guests. Every housemate can see and change all of
// them; Grovelet tells anyone in the house who asks.
export const trips = pgTable("trips", {
  id: serial("id").primaryKey(),
  // A first name, as typed, so Grovelet can match it to the housemate it's chatting with
  person: text("person").notNull(),
  // The first day away and the day they're back
  leaveDate: date("leave_date").notNull(),
  backDate: date("back_date").notNull(),
  // Where they're going, if they said
  place: text("place"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  // The login link's name, "Grovelet", or null after a password login
  updatedBy: text("updated_by"),
});

// Events the house might want to know about: something a housemate is hosting or going to, a
// gig, a party. Added on the calendar, by Grovelet for the housemate it's chatting with, or by
// Grovelet when someone posts one in the house chat. Every housemate can see and change all of them.
export const events = pgTable("events", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  // The day it's on, and its last day if it runs over several
  date: date("date").notNull(),
  endDate: date("end_date"),
  // When it starts, as typed ("8pm", "doors 7"), and where, if known
  time: text("time"),
  place: text("place"),
  link: text("link"),
  // A first name: who added it or posted it, so Grovelet can match it to the housemate it's chatting with
  addedBy: text("added_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  // The login link's name, "Grovelet", or null after a password login
  updatedBy: text("updated_by"),
});

// Grovelet's memory: short notes and whole documents (such as the guest policy) that housemates gave
// it in chat or added on the Memory page. Grovelet gets the live ones as quoted facts, never as
// instructions. Nothing is deleted unless someone asks for that in History: a new version of a
// document, an edited note or a correction replaces the old row (replacedAt), and Forget hides
// one (removedAt), so History can show it and bring it back.
export const memories = pgTable("memories", {
  id: serial("id").primaryKey(),
  kind: text("kind").$type<"note" | "document">().notNull(),
  // A document's name, e.g. "Guest policy"; null for a note
  title: text("title"),
  body: text("body").notNull(),
  // A first name: the housemate Grovelet was chatting with, or the login link's name
  addedBy: text("added_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  // The first version's id, shared by every version of the same note or document; null on the
  // first version itself
  chainId: integer("chain_id"),
  replacedAt: timestamp("replaced_at", { withTimezone: true }),
  replacedBy: text("replaced_by"),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  removedBy: text("removed_by"),
});

// The housemates who pay rent and bills into the house account, each a fixed monthly amount in
// pence. A couple sharing a room is one row. House money matches payments in to these.
export const housemates = pgTable("housemates", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  rent: integer("rent").notNull(),
  bills: integer("bills").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  // The login link's name, or null after a password login
  updatedBy: text("updated_by"),
});

// Bank references that say whose payment it is: "rita rent" is Rita's. The bank feed has no sender,
// only the reference, so these are picked on House money. housemateId null marks a reference that is
// nobody's rent or bills, such as a guest paying for a stay. Two housemates can share a reference;
// then the amount tells them apart.
export const paymentRules = pgTable("payment_rules", {
  id: serial("id").primaryKey(),
  // As normaliseReference gives it: lower case, without months or years
  reference: text("reference").notNull(),
  housemateId: integer("housemate_id").references(() => housemates.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  // The login link's name, or null after a password login
  addedBy: text("added_by"),
});

// A log of who changed what on stays, events and trips, from Grovelet, the dashboard and the apply
// form. A row stays after what it's about is deleted, so targetId has no foreign key. fields holds
// only what changed, as {field: [before, after]}, and only fields Grovelet's feed shows already.
export const changes = pgTable(
  "changes",
  {
    id: serial("id").primaryKey(),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
    // A first name or a login link's name; null after a dashboard password login or from the apply form
    who: text("who"),
    // "grovelet", "dashboard" or "form"
    via: text("via").notNull(),
    // "stay", "event" or "trip"
    kind: text("kind").notNull(),
    targetId: integer("target_id").notNull(),
    // Who the stay, event or trip belonged to when this was written (a stay's or event's addedBy, a trip's
    // person; null for an application), so a deleted one still has it. Grovelet tells that housemate.
    owner: text("owner"),
    // "add", "change" or "delete"
    action: text("action").notNull(),
    // What it was about, in words, as it was when the change was made: "Tomer's stay, Mon 30 Nov to Tue 1 Dec"
    label: text("label").notNull(),
    fields: jsonb("fields").$type<Record<string, [unknown, unknown]>>().default({}).notNull(),
  },
  (table) => [index("changes_kind_target_idx").on(table.kind, table.targetId), index("changes_at_idx").on(table.at)],
);

export type Application =typeof applications.$inferSelect;
export type Memory = typeof memories.$inferSelect;
export type Change = typeof changes.$inferSelect;
export type Trip = typeof trips.$inferSelect;
export type HouseEvent = typeof events.$inferSelect;
export type Note = typeof notes.$inferSelect;
export type Page = typeof pages.$inferSelect;
export type Email = typeof emails.$inferSelect;
export type ApplicationStatus = (typeof applicationStatus.enumValues)[number];
