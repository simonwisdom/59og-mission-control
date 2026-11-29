"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, notes, type Application } from "@/db/schema";
import { requireSession, sessionName } from "@/lib/auth";
import { logChange, type Tx } from "@/lib/change-log";
import { stayChange, stayShown } from "@/lib/changes";
import { REVIEWER_COOKIE, isStatus } from "@/lib/review";


// Approving, declining or reopening an application changes whether the stay is confirmed, or puts it
// in or takes it out of the feed (a declined one isn't in it)
async function logStatusChange(tx: Tx, who: string | null, before: Application, after: Application) {
  const wasShown = stayShown(before);
  const isShown = stayShown(after);
  const { label, kind, fields, owner } = stayChange(wasShown ? before : after, after);
  const base = { who, owner, via: "dashboard", kind, id: after.id, label } as const;
  if (wasShown && !isShown) {
    await logChange(tx, { ...base, action: "delete", label: stayChange(before, null).label, fields: {} });
  } else if (!wasShown && isShown) {
    await logChange(tx, { ...base, action: "add", fields: {} });
  } else if (isShown && fields.confirmed) {
    await logChange(tx, { ...base, action: "change", fields: { confirmed: fields.confirmed } });
  }
}

export async function setStatus(applicationId: number, formData: FormData) {
  await requireSession();
  const status = formData.get("status");
  if (!isStatus(status)) throw new Error(`Invalid status: ${String(status)}`);

  const who = await sessionName();
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(applications).where(eq(applications.id, applicationId)).for("update");
    const [saved] = await tx.update(applications).set({ status }).where(eq(applications.id, applicationId)).returning();
    if (before && saved) await logStatusChange(tx, who, before, saved);
  });
  revalidatePath("/dashboard", "layout");
}

// Notes go with it (the foreign key cascades)
export async function deleteApplication(applicationId: number) {
  await requireSession();
  const who = await sessionName();
  await db.transaction(async (tx) => {
    // Locked first, so a change made at the same moment is logged before the delete, not lost
    await tx.select({ id: applications.id }).from(applications).where(eq(applications.id, applicationId)).for("update");
    const [gone] = await tx.delete(applications).where(eq(applications.id, applicationId)).returning();
    // A declined one was never in the feed, so its going isn't a change anyone sees
    if (gone && stayShown(gone)) {
      const { label, kind, owner } = stayChange(gone, null);
      await logChange(tx, { who, owner, via: "dashboard", kind, id: gone.id, action: "delete", label, fields: {} });
    }
  });
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/applications");
}

export async function addNote(applicationId: number, formData: FormData) {
  await requireSession();
  const author = String(formData.get("author") ?? "").trim().slice(0, 100);
  const body = String(formData.get("body") ?? "").trim().slice(0, 5000);
  if (!author || !body) return;

  await db.insert(notes).values({ applicationId, author, body });
  (await cookies()).set(REVIEWER_COOKIE, author, {
    httpOnly: true,
    sameSite: "lax",
    path: "/dashboard",
    maxAge: 365 * 24 * 60 * 60,
  });
  revalidatePath(`/dashboard/applications/${applicationId}`);
}
