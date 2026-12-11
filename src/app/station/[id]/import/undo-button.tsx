"use client";

import { useActionState } from "react";
import { undoImport, type ImportState } from "./actions";

/** Импортын багцыг буцаах (ээлж, хэмжилт, орлого, бүртгэлийг хамт устгана) */
export function UndoImportButton({ stationId, batch, label }: { stationId: string; batch: string; label: string }) {
  const [state, action, pending] = useActionState<ImportState, FormData>((_, f) => undoImport(f), null);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm(`${label} импортыг буцаах уу?\n\nЭнэ импортоор орсон бүх ээлж (заалт, хэмжилт, төлбөр, гэрээт / дотоод, залин, шилжүүлэг) устна.`)) e.preventDefault();
      }}
    >
      <input type="hidden" name="station_id" value={stationId} />
      <input type="hidden" name="batch" value={batch} />
      <button disabled={pending} className="text-sm text-brand hover:underline">{pending ? "Буцааж байна..." : "Буцаах"}</button>
      {state && !state.ok && <span className="ml-2 text-xs text-brand">{state.message}</span>}
    </form>
  );
}
