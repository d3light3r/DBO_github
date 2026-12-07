"use client";

import { useActionState } from "react";
import { sendAanbNow, testAanbToken } from "../actions";

export function AanbButtons() {
  const [sendState, send, sending] = useActionState(sendAanbNow, null);
  const [testState, test, testing] = useActionState(testAanbToken, null);
  const st = sendState ?? testState;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <form action={test}>
          <button className="btn-ghost text-sm" disabled={testing}>{testing ? "Шалгаж байна…" : "Холболт шалгах (token)"}</button>
        </form>
        <form action={send}>
          <button
            className="btn-primary text-sm"
            disabled={sending}
            onClick={(e) => {
              if (!confirm("Илгээгээгүй бүх хэмжилтийг одоо ААНБ руу илгээх үү?")) e.preventDefault();
            }}
          >
            {sending ? "Илгээж байна…" : "Одоо илгээх"}
          </button>
        </form>
      </div>
      {st && <p className={`rounded-lg px-3 py-2 text-sm ${st.ok ? "bg-emerald-50 text-emerald-700" : "bg-brand-soft text-brand"}`}>{st.message}</p>}
    </div>
  );
}
