"use client";

import { useActionState } from "react";
import { createShareAction, type ShareState } from "./actions";
import CopyBox from "./copy-box";

export default function ShareForm({ shopId }: { shopId: string }) {
  const [state, action, pending] = useActionState<ShareState, FormData>(createShareAction, null);
  return (
    <form action={action} className="form" style={{ marginTop: 8 }}>
      <input type="hidden" name="shopId" value={shopId} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <input name="label" placeholder="Hvem er det til? (fx revisor)" maxLength={80} style={{ flex: "1 1 220px" }} />
        <button type="submit" className="btn ghost" disabled={pending}>{pending ? "Laver link …" : "Lav delelink (30 dage)"}</button>
      </div>
      {state && !state.ok && <p className="msg bad">{state.error}</p>}
      {state && state.ok && <CopyBox label="Delelink (vises kun nu)" text={state.link} rows={2} />}
    </form>
  );
}
