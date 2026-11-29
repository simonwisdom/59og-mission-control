import { db } from "@/db";
import { changes } from "@/db/schema";
import type { ChangeAction, ChangeFields, ChangeKind, ChangeVia } from "./changes";

// The handle a transaction gives; db itself does too
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Writes one row in the log. Call it inside the same transaction as the edit, so a log that can't
// be written takes the edit with it rather than leaving a change nobody can see.
export async function logChange(
  tx: Tx,
  entry: { who: string | null; owner: string | null; via: ChangeVia; kind: ChangeKind; id: number; action: ChangeAction; label: string; fields: ChangeFields },
) {
  await tx.insert(changes).values({
    who: entry.who,
    via: entry.via,
    kind: entry.kind,
    targetId: entry.id,
    owner: entry.owner,
    action: entry.action,
    label: entry.label,
    fields: entry.fields,
  });
}

// Logs a described change (from stayChange, eventChange or tripChange). A save that changed nothing
// isn't a change, so it leaves no row.
export async function logDescribed(
  tx: Tx,
  who: { who: string | null; via: ChangeVia },
  id: number,
  action: ChangeAction,
  described: { kind: ChangeKind; label: string; fields: ChangeFields; owner: string | null },
) {
  if (action === "change" && Object.keys(described.fields).length === 0) return;
  await logChange(tx, { ...who, id, action, kind: described.kind, label: described.label, fields: described.fields, owner: described.owner });
}
