import { eq } from "drizzle-orm";
import { db } from "@/db";
import { trips } from "@/db/schema";
import { botTokenMatches } from "@/lib/bot-summary";
import { logDescribed, type Tx } from "@/lib/change-log";
import { botPerson, tripChange } from "@/lib/changes";
import { parseTrip } from "@/lib/trips";

// Grovelet changes or deletes a trip here. It sends the name of the housemate it's chatting with
// as "person", which is required (400 without it) and goes in the change log. Any housemate can
// change or delete any trip.

async function start(request: Request, ctx: RouteContext<"/api/bot/trips/[id]">) {
  if (!botTokenMatches(request.headers.get("authorization"), process.env.BOT_API_TOKEN)) {
    return { error: new Response("Not found", { status: 404 }) };
  }
  const id = Number((await ctx.params).id);
  const body = await request.json().catch(() => null);
  const person = botPerson(body);
  if (!person) return { error: Response.json({ error: "Say which housemate is asking, as person" }, { status: 400 }) };
  return { id, body: body as Record<string, unknown>, person };
}

const lock = (tx: Tx, id: number) => (Number.isInteger(id) ? tx.select().from(trips).where(eq(trips.id, id)).for("update") : Promise.resolve([]));

// Body: {"person", "leaveDate", "backDate", "place"?, "traveller"?}. person is who's asking, so who's
// going stays as it was unless the body carries traveller.
export async function PUT(request: Request, ctx: RouteContext<"/api/bot/trips/[id]">) {
  const started = await start(request, ctx);
  if (started.error) return started.error;
  const { id, body, person } = started;

  // Read with a lock inside the transaction that writes and logs, so two edits at once can't
  // overwrite each other or log the wrong "before"
  return db.transaction(async (tx) => {
    const [row] = await lock(tx, id);
    if (!row) return Response.json({ error: "No such trip" }, { status: 404 });
    const parsed = parseTrip({ ...body, person: body.traveller ?? row.person });
    if (!parsed.success) return Response.json({ errors: parsed.errors }, { status: 400 });

    const [saved] = await tx
      .update(trips)
      .set({ ...parsed.data, updatedBy: "Grovelet", updatedAt: new Date() })
      .where(eq(trips.id, row.id))
      .returning();
    await logDescribed(tx, { who: person, via: "grovelet" }, saved.id, "change", tripChange(row, saved));
    return Response.json(saved);
  });
}

// Body: {"person"}
export async function DELETE(request: Request, ctx: RouteContext<"/api/bot/trips/[id]">) {
  const started = await start(request, ctx);
  if (started.error) return started.error;
  const { id, person } = started;

  return db.transaction(async (tx) => {
    const [row] = await lock(tx, id);
    if (!row) return Response.json({ error: "No such trip" }, { status: 404 });
    await tx.delete(trips).where(eq(trips.id, row.id));
    await logDescribed(tx, { who: person, via: "grovelet" }, row.id, "delete", tripChange(row, null));
    return new Response(null, { status: 204 });
  });
}
