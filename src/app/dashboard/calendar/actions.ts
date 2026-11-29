"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { applications, events, trips } from "@/db/schema";
import { requireSession, sessionName } from "@/lib/auth";
import { logDescribed } from "@/lib/change-log";
import { eventChange, stayChange, tripChange } from "@/lib/changes";
import { parseEvent, type EventErrors } from "@/lib/events";
import { parseStay, stayRow, type StayErrors } from "@/lib/stays";
import { parseTrip, type TripErrors } from "@/lib/trips";

// Every add, change and delete below leaves a row in the change log, in the same transaction as the
// edit, so the History on each form and Grovelet's feed can say who did what.

export type TripFormState = { errors: TripErrors } | undefined;

// Adds a trip, or changes one when tripId is given. Any housemate can change any trip, like
// everything else on the dashboard.
export async function saveTrip(tripId: number | null, _prev: TripFormState, formData: FormData): Promise<TripFormState> {
  await requireSession();
  const parsed = parseTrip(Object.fromEntries(formData));
  if (!parsed.success) return { errors: parsed.errors };

  const updatedBy = await sessionName();
  const by = { who: updatedBy, via: "dashboard" } as const;
  await db.transaction(async (tx) => {
    if (tripId === null) {
      const [saved] = await tx.insert(trips).values({ ...parsed.data, updatedBy }).returning();
      await logDescribed(tx, by, saved.id, "add", tripChange(null, saved));
      return;
    }
    const [before] = await tx.select().from(trips).where(eq(trips.id, tripId)).for("update");
    const [saved] = await tx.update(trips).set({ ...parsed.data, updatedBy, updatedAt: new Date() }).where(eq(trips.id, tripId)).returning();
    if (before && saved) await logDescribed(tx, by, saved.id, "change", tripChange(before, saved));
  });
  revalidatePath("/dashboard", "layout");
  redirect(`/dashboard/calendar?month=${parsed.data.leaveDate.slice(0, 7)}`);
}

export async function deleteTrip(tripId: number) {
  await requireSession();
  const who = await sessionName();
  await db.transaction(async (tx) => {
    const [gone] = await tx.select().from(trips).where(eq(trips.id, tripId)).for("update");
    if (gone) await tx.delete(trips).where(eq(trips.id, gone.id));
    if (gone) await logDescribed(tx, { who, via: "dashboard" }, gone.id, "delete", tripChange(gone, null));
  });
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/calendar");
}

export type EventFormState = { errors: EventErrors } | undefined;

// Adds an event, or changes one when eventId is given. Like trips, any housemate can change any event.
export async function saveEvent(eventId: number | null, _prev: EventFormState, formData: FormData): Promise<EventFormState> {
  await requireSession();
  const parsed = parseEvent(Object.fromEntries(formData));
  if (!parsed.success) return { errors: parsed.errors };

  const updatedBy = await sessionName();
  const by = { who: updatedBy, via: "dashboard" } as const;
  await db.transaction(async (tx) => {
    if (eventId === null) {
      const [saved] = await tx.insert(events).values({ ...parsed.data, updatedBy }).returning();
      await logDescribed(tx, by, saved.id, "add", eventChange(null, saved));
      return;
    }
    const [before] = await tx.select().from(events).where(eq(events.id, eventId)).for("update");
    const [saved] = await tx.update(events).set({ ...parsed.data, updatedBy, updatedAt: new Date() }).where(eq(events.id, eventId)).returning();
    if (before && saved) await logDescribed(tx, by, saved.id, "change", eventChange(before, saved));
  });
  revalidatePath("/dashboard", "layout");
  redirect(`/dashboard/calendar?month=${parsed.data.date.slice(0, 7)}`);
}

export async function deleteEvent(eventId: number) {
  await requireSession();
  const who = await sessionName();
  await db.transaction(async (tx) => {
    const [gone] = await tx.select().from(events).where(eq(events.id, eventId)).for("update");
    if (gone) await tx.delete(events).where(eq(events.id, gone.id));
    if (gone) await logDescribed(tx, { who, via: "dashboard" }, gone.id, "delete", eventChange(gone, null));
  });
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/calendar");
}

export type StayFormState = { errors: StayErrors } | undefined;

// Adds a housemate's own guest, confirmed, or changes one when stayId is given. Like trips, any
// housemate can change any of these on the dashboard.
export async function saveStay(stayId: number | null, _prev: StayFormState, formData: FormData): Promise<StayFormState> {
  await requireSession();
  const parsed = parseStay(Object.fromEntries(formData));
  if (!parsed.success) return { errors: parsed.errors };

  const by = { who: await sessionName(), via: "dashboard" } as const;
  await db.transaction(async (tx) => {
    if (stayId === null) {
      const [saved] = await tx.insert(applications).values(stayRow(parsed.data)).returning();
      await logDescribed(tx, by, saved.id, "add", stayChange(null, saved));
      return;
    }
    const mine = and(eq(applications.id, stayId), isNotNull(applications.addedBy));
    const [before] = await tx.select().from(applications).where(mine).for("update");
    const [saved] = await tx.update(applications).set(parsed.data).where(mine).returning();
    if (before && saved) await logDescribed(tx, by, saved.id, "change", stayChange(before, saved));
  });
  revalidatePath("/dashboard", "layout");
  redirect(`/dashboard/calendar?month=${parsed.data.arrivalDate.slice(0, 7)}`);
}

// Only a housemate's stay: an application is deleted from its own page
export async function deleteStay(stayId: number) {
  await requireSession();
  const who = await sessionName();
  await db.transaction(async (tx) => {
    const mine = and(eq(applications.id, stayId), isNotNull(applications.addedBy));
    const [gone] = await tx.select().from(applications).where(mine).for("update");
    if (gone) await tx.delete(applications).where(eq(applications.id, gone.id));
    if (gone) await logDescribed(tx, { who, via: "dashboard" }, gone.id, "delete", stayChange(gone, null));
  });
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/calendar");
}
