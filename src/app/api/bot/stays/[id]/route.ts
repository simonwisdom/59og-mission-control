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
// all (403).

async function findStay(request: Request, ctx: RouteContext<"/api/bot/stays/[id]">) {
  if (!botTokenMatches(request.headers.get("authorization"), process.env.BOT_API_TOKEN)) {
    return { error: new Response("Not found", { status: 404 }) };
  }
  const id = Number((await ctx.params).id);
  const json = await request.json().catch(() => null);
  const body: Record<string, unknown> = json && typeof json === "object" ? json : {};
  const person = botPerson(body);
  if (!person) return { error: Response.json({ error: "Say which housemate is asking, as person" }, { status: 400 }) };
  const [stay] = Number.isInteger(id) ? await db.select().from(applications).where(eq(applications.id, id)) : [];
  if (!stay) return { error: Response.json({ error: "No such stay" }, { status: 404 }) };
  const refusal = botStayRefusal(stay);
  if (refusal) return { error: Response.json({ error: refusal }, { status: 403 }) };
  return { stay, body, person };
}

// Body: {"person"} and any of "name", "partySize", "arrivalDate", "departureDate", "addedBy",
// "room" (40 characters at most; null or "" clears it). What's left out stays as it was (Grovelet
// only sees a guest's first name), and so does whether it's confirmed (that only changes through
// approve). Answers the saved stay, 400 with {"errors": {field: message}}, 403 or 404.
export async function PUT(request: Request, ctx: RouteContext<"/api/bot/stays/[id]">) {
  const found = await findStay(request, ctx);
  if (found.error) return found.error;
  const { name, partySize, arrivalDate, departureDate, addedBy, room } = found.stay;
  const parsed = parseStay({ name, partySize, arrivalDate, departureDate, addedBy, room, ...found.body, confirmed: undefined });
  if (!parsed.success) return Response.json({ errors: parsed.errors }, { status: 400 });

  // The edit and its log row stand or fall together
  const stay = await db.transaction(async (tx) => {
    const [saved] = await tx.update(applications).set(parsed.data).where(eq(applications.id, found.stay.id)).returning();
    if (saved) await logDescribed(tx, { who: found.person, via: "grovelet" }, saved.id, "change", stayChange(found.stay, saved));
    return saved;
  });
  if (!stay) return Response.json({ error: "No such stay" }, { status: 404 });
  return Response.json(stay);
}

// Body: {"person"}
export async function DELETE(request: Request, ctx: RouteContext<"/api/bot/stays/[id]">) {
  const found = await findStay(request, ctx);
  if (found.error) return found.error;
  await db.transaction(async (tx) => {
    const [gone] = await tx.delete(applications).where(eq(applications.id, found.stay.id)).returning();
    if (gone) await logDescribed(tx, { who: found.person, via: "grovelet" }, gone.id, "delete", stayChange(gone, null));
  });
  return new Response(null, { status: 204 });
}
