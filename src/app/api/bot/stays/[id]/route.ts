import { eq } from "drizzle-orm";
import { db } from "@/db";
import { applications } from "@/db/schema";
import { botTokenMatches } from "@/lib/bot-summary";
import { logDescribed } from "@/lib/change-log";
import { botPerson, stayChange } from "@/lib/changes";
import { botStayRefusal, parseStay } from "@/lib/stays";

// Grovelet changes or deletes a housemate's stay here. It sends the name of the housemate it's
// chatting with as "person", which is required (400 without it) and goes in the change log. Any
// housemate can change or delete any housemate's stay; an application can't be changed here at
// all (403). The stay is read with a lock inside the same transaction as the write and the log
// row, so two edits at once can't overwrite each other or log the wrong "before".

async function start(request: Request, ctx: RouteContext<"/api/bot/stays/[id]">) {
  if (!botTokenMatches(request.headers.get("authorization"), process.env.BOT_API_TOKEN)) {
    return { error: new Response("Not found", { status: 404 }) };
  }
  const id = Number((await ctx.params).id);
  const json = await request.json().catch(() => null);
  const body: Record<string, unknown> = json && typeof json === "object" ? json : {};
  const person = botPerson(body);
  if (!person) return { error: Response.json({ error: "Say which housemate is asking, as person" }, { status: 400 }) };
  return { id, body, person };
}

// Body: {"person"} and any of "name", "partySize", "arrivalDate", "departureDate", "addedBy",
// "room" (40 characters at most; null or "" clears it). What's left out stays as it was (Grovelet
// only sees a guest's first name), and so does whether it's confirmed (that only changes through
// approve). Answers the saved stay, 400 with {"errors": {field: message}}, 403 or 404.
export async function PUT(request: Request, ctx: RouteContext<"/api/bot/stays/[id]">) {
  const started = await start(request, ctx);
  if (started.error) return started.error;
  const { id, body, person } = started;

  return db.transaction(async (tx) => {
    const [stay] = Number.isInteger(id) ? await tx.select().from(applications).where(eq(applications.id, id)).for("update") : [];
    if (!stay) return Response.json({ error: "No such stay" }, { status: 404 });
    const refusal = botStayRefusal(stay);
    if (refusal) return Response.json({ error: refusal }, { status: 403 });

    // What the body leaves out comes from the locked row, not from an earlier read
    const { name, partySize, arrivalDate, departureDate, addedBy, room } = stay;
    const parsed = parseStay({ name, partySize, arrivalDate, departureDate, addedBy, room, ...body, confirmed: undefined });
    if (!parsed.success) return Response.json({ errors: parsed.errors }, { status: 400 });

    const [saved] = await tx.update(applications).set(parsed.data).where(eq(applications.id, stay.id)).returning();
    await logDescribed(tx, { who: person, via: "grovelet" }, saved.id, "change", stayChange(stay, saved));
    return Response.json(saved);
  });
}

// Body: {"person"}
export async function DELETE(request: Request, ctx: RouteContext<"/api/bot/stays/[id]">) {
  const started = await start(request, ctx);
  if (started.error) return started.error;
  const { id, person } = started;

  return db.transaction(async (tx) => {
    const [stay] = Number.isInteger(id) ? await tx.select().from(applications).where(eq(applications.id, id)).for("update") : [];
    if (!stay) return Response.json({ error: "No such stay" }, { status: 404 });
    const refusal = botStayRefusal(stay);
    if (refusal) return Response.json({ error: refusal }, { status: 403 });
    await tx.delete(applications).where(eq(applications.id, stay.id));
    await logDescribed(tx, { who: person, via: "grovelet" }, stay.id, "delete", stayChange(stay, null));
    return new Response(null, { status: 204 });
  });
}
