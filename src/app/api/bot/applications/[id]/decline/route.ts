import { eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, notes } from "@/db/schema";
import { declineRefusal } from "@/lib/bot-applications";
import { botTokenMatches } from "@/lib/bot-summary";
import { logChange } from "@/lib/change-log";
import { stayChange } from "@/lib/changes";

// Grovelet declines a guest application here after a housemate said yes in a chat. Same key as the
// summary feed. Body: {"person"}, the housemate Grovelet was chatting with; a note on the application
// says they declined it through Grovelet. Only a pending application from the form can be declined
// this way (a housemate's own stay is taken off instead); anything else answers 409. The applicant
// isn't told, as when it's declined on the dashboard.
export async function POST(request: Request, ctx: RouteContext<"/api/bot/applications/[id]/decline">) {
  if (!botTokenMatches(request.headers.get("authorization"), process.env.BOT_API_TOKEN)) {
    return new Response("Not found", { status: 404 });
  }
  const id = Number((await ctx.params).id);
  const body = await request.json().catch(() => null);
  const person = body && typeof body === "object" && typeof body.person === "string" ? body.person.trim().slice(0, 40) : "";
  if (!person) return Response.json({ error: "Say who's declining" }, { status: 400 });

  // Locked inside the transaction that declines and logs it, so two declines at once leave one note
  // and one log row, and one answered on the dashboard meanwhile isn't overwritten
  return db.transaction(async (tx) => {
    const [application] = Number.isInteger(id) ? await tx.select().from(applications).where(eq(applications.id, id)).for("update") : [];
    const refusal = declineRefusal(application);
    if (refusal) return Response.json(refusal.body, { status: refusal.status });

    const [declined] = await tx.update(applications).set({ status: "declined" }).where(eq(applications.id, id)).returning();
    await tx.insert(notes).values({ applicationId: id, author: person, body: "Declined through Grovelet." });
    // A declined stay leaves the feed, so it's logged as taken off, as the dashboard logs a decline
    const { kind, label, owner } = stayChange(application, null);
    await logChange(tx, { who: person, owner, via: "grovelet", kind, id, action: "delete", label, fields: {} });
    return Response.json(declined);
  });
}
