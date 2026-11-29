import { eq } from "drizzle-orm";
import { db } from "@/db";
import { trips } from "@/db/schema";
import { botTokenMatches } from "@/lib/bot-summary";
import { logDescribed } from "@/lib/change-log";
import { botPerson, tripChange } from "@/lib/changes";
import { parseTrip } from "@/lib/trips";

// Grovelet changes or deletes a trip here. It sends the name of the housemate it's chatting with
// as "person", which is required (400 without it) and goes in the change log. Any housemate can
// change or delete any trip.

async function findTrip(request: Request, ctx: RouteContext<"/api/bot/trips/[id]">) {
  if (!botTokenMatches(request.headers.get("authorization"), process.env.BOT_API_TOKEN)) {
    return { error: new Response("Not found", { status: 404 }) };
  }
  const id = Number((await ctx.params).id);
  const body = await request.json().catch(() => null);
  const person = botPerson(body);
  if (!person) return { error: Response.json({ error: "Say which housemate is asking, as person" }, { status: 400 }) };
  const [trip] = Number.isInteger(id) ? await db.select().from(trips).where(eq(trips.id, id)) : [];
  if (!trip) return { error: Response.json({ error: "No such trip" }, { status: 404 }) };
  return { trip, body: body as Record<string, unknown>, person };
}

// Body: {"person", "leaveDate", "backDate", "place"?, "traveller"?}. person is who's asking, so who's
// going stays as it was unless the body carries traveller.
export async function PUT(request: Request, ctx: RouteContext<"/api/bot/trips/[id]">) {
  const found = await findTrip(request, ctx);
  if (found.error) return found.error;
  const parsed = parseTrip({ ...found.body, person: found.body.traveller ?? found.trip.person });
  if (!parsed.success) return Response.json({ errors: parsed.errors }, { status: 400 });

  const trip = await db.transaction(async (tx) => {
    const [saved] = await tx
      .update(trips)
      .set({ ...parsed.data, updatedBy: "Grovelet", updatedAt: new Date() })
      .where(eq(trips.id, found.trip.id))
      .returning();
    if (saved) await logDescribed(tx, { who: found.person, via: "grovelet" }, saved.id, "change", tripChange(found.trip, saved));
    return saved;
  });
  if (!trip) return Response.json({ error: "No such trip" }, { status: 404 });
  return Response.json(trip);
}

// Body: {"person"}
export async function DELETE(request: Request, ctx: RouteContext<"/api/bot/trips/[id]">) {
  const found = await findTrip(request, ctx);
  if (found.error) return found.error;
  await db.transaction(async (tx) => {
    const [gone] = await tx.delete(trips).where(eq(trips.id, found.trip.id)).returning();
    if (gone) await logDescribed(tx, { who: found.person, via: "grovelet" }, gone.id, "delete", tripChange(gone, null));
  });
  return new Response(null, { status: 204 });
}
