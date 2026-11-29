import { eq } from "drizzle-orm";
import { db } from "@/db";
import { events } from "@/db/schema";
import { botTokenMatches } from "@/lib/bot-summary";
import { logDescribed, type Tx } from "@/lib/change-log";
import { botPerson, eventChange } from "@/lib/changes";
import { parseEvent } from "@/lib/events";

// Grovelet changes or deletes an event here. It sends the name of the housemate it's chatting with
// as "person", which is required (400 without it) and goes in the change log. Any housemate can
// change or delete any event.

async function start(request: Request, ctx: RouteContext<"/api/bot/events/[id]">) {
  if (!botTokenMatches(request.headers.get("authorization"), process.env.BOT_API_TOKEN)) {
    return { error: new Response("Not found", { status: 404 }) };
  }
  const id = Number((await ctx.params).id);
  const body = await request.json().catch(() => null);
  const person = botPerson(body);
  if (!person) return { error: Response.json({ error: "Say which housemate is asking, as person" }, { status: 400 }) };
  return { id, body: body as Record<string, unknown>, person };
}

const lock = (tx: Tx, id: number) => (Number.isInteger(id) ? tx.select().from(events).where(eq(events.id, id)).for("update") : Promise.resolve([]));

// Body: {"person", "title", "date", "endDate"?, "time"?, "place"?, "link"?, "addedBy"?}. Who added it
// stays as it was unless the body carries addedBy.
export async function PUT(request: Request, ctx: RouteContext<"/api/bot/events/[id]">) {
  const started = await start(request, ctx);
  if (started.error) return started.error;
  const { id, body, person } = started;

  // Read with a lock inside the transaction that writes and logs, so two edits at once can't
  // overwrite each other or log the wrong "before"
  return db.transaction(async (tx) => {
    const [row] = await lock(tx, id);
    if (!row) return Response.json({ error: "No such event" }, { status: 404 });
    const parsed = parseEvent({ ...body, addedBy: body.addedBy ?? row.addedBy });
    if (!parsed.success) return Response.json({ errors: parsed.errors }, { status: 400 });

    const [saved] = await tx
      .update(events)
      .set({ ...parsed.data, updatedBy: "Grovelet", updatedAt: new Date() })
      .where(eq(events.id, row.id))
      .returning();
    await logDescribed(tx, { who: person, via: "grovelet" }, saved.id, "change", eventChange(row, saved));
    return Response.json(saved);
  });
}

// Body: {"person"}
export async function DELETE(request: Request, ctx: RouteContext<"/api/bot/events/[id]">) {
  const started = await start(request, ctx);
  if (started.error) return started.error;
  const { id, person } = started;

  return db.transaction(async (tx) => {
    const [row] = await lock(tx, id);
    if (!row) return Response.json({ error: "No such event" }, { status: 404 });
    await tx.delete(events).where(eq(events.id, row.id));
    await logDescribed(tx, { who: person, via: "grovelet" }, row.id, "delete", eventChange(row, null));
    return new Response(null, { status: 204 });
  });
}
