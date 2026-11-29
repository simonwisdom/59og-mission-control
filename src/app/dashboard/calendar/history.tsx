import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { changes } from "@/db/schema";
import { describeChange, type ChangeKind } from "@/lib/changes";

// The last few changes to one stay, event or trip, newest first, under its edit form
const SHOWN = 15;

export async function History({ kind, id }: { kind: ChangeKind; id: number }) {
  const rows = await db
    .select()
    .from(changes)
    .where(and(eq(changes.kind, kind), eq(changes.targetId, id)))
    .orderBy(desc(changes.at), desc(changes.id))
    .limit(SHOWN);
  if (rows.length === 0) return null;

  return (
    <section className="card mt-4">
      <h2 className="hand text-lg">History</h2>
      <ul className="mt-2 space-y-1.5 text-sm text-muted">
        {rows.map((row) => (
          <li key={row.id}>{describeChange(row)}</li>
        ))}
      </ul>
    </section>
  );
}
