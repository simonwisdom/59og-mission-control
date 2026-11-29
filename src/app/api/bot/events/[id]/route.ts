import { eq } from "drizzle-orm";
import { db } from "@/db";
import { events } from "@/db/schema";
import { botTokenMatches } from "@/lib/bot-summary";
import { logDescribed } from "@/lib/change-log";
import { botPerson, eventChange } from "@/lib/changes";
import { parseEvent } from "@/lib/events";

// Grovelet changes or deletes an event here. It sends the name of the housemate it's chatting with
// as "person", which is required (400 without it) and goes in the change log. Any housemate can
// change or delete any event.

async function findEvent(request: Request, ctx: RouteContext<"/api/bot/events/[id]">) {
  if (!botTokenMatches(request.headers.get("authorization"), process.env.BOT_API_TOKEN)) {
    return { error: new Response("Not found", { status: 404 }) };
  }
  const id = Number((await ctx.params).id);
  const body = await request.json().catch(() => null);
  const person = botPerson(body);
  if (!person) return { error: Response.json({ error: "Say which housemate is asking, as person" }, { status: 400 }) };
  const [event] = Number.isInteger(id) ? await db.select().from(events).where(eq(events.id, id)) : [];
  if (!event) return { error: Response.json({ error: "No such event" }, { status: 404 }) };
  return { event, body: body as Record<string, unknown>, person };
}

// Body: {"person", "title", "date", "endDate"?, "time"?, "place"?, "link"?, "addedBy"?}. Who added it
// stays as it was unless the body carries addedBy.
export async function PUT(request: Request, ctx: RouteContext<"/api/bot/events/[id]">) {
  const found = await findEvent(request, ctx);
  if (found.error) return found.error;
  const parsed = parseEvent({ ...found.body, addedBy: found.body.addedBy ?? found.event.addedBy });
  if (!parsed.success) return Response.json({ errors: parsed.errors }, { status: 400 });

  const event = await db.transaction(async (tx) => {
    const [saved] = await tx
      .update(events)
      .set({ ...parsed.data, updatedBy: "Grovelet", updatedAt: new Date() })
      .where(eq(events.id, found.event.id))
      .returning();
    if (saved) await logDescribed(tx, { who: found.person, via: "grovelet" }, saved.id, "change", eventChange(found.event, saved));
    return saved;
  });
  if (!event) return Response.json({ error: "No such event" }, { status: 404 });
  return Response.json(event);
}

// Body: {"person"}
export async function DELETE(request: Request, ctx: RouteContext<"/api/bot/events/[id]">) {
  const found = await findEvent(request, ctx);
  if (found.error) return found.error;
  await db.transaction(async (tx) => {
    const [gone] = await tx.delete(events).where(eq(events.id, found.event.id)).returning();
    if (gone) await logDescribed(tx, { who: found.person, via: "grovelet" }, gone.id, "delete", eventChange(gone, null));
  });
  return new Response(null, { status: 204 });
}
