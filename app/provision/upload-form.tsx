"use client";

import { useActionState } from "react";
import { uploadCommissionsAction, type UploadState } from "./actions";
import { NETWORKS } from "@/lib/commissions";

export default function UploadForm({ shopId }: { shopId: string }) {
  const [state, action, pending] = useActionState<UploadState, FormData>(uploadCommissionsAction, null);
  return (
    <form action={action} className="form">
      <input type="hidden" name="shopId" value={shopId} />
      <div className="fgrid">
        <label>
          <span>Netværk</span>
          <select name="network" required defaultValue="">
            <option value="" disabled>Vælg netværk</option>
            {NETWORKS.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
          </select>
        </label>
        <label>
          <span>CSV-fil med salg/provision</span>
          <input type="file" name="file" accept=".csv,text/csv,text/plain" required />
          <small>Skal have en kolonne med ordre-id. Provision, status, dato og partner læses, hvis de findes.</small>
        </label>
      </div>
      <button type="submit" className="btn" disabled={pending}>{pending ? "Læser filen …" : "Upload"}</button>
      {state && !state.ok && <p className="msg bad">{state.error}</p>}
      {state && state.ok && <p className="msg ok">{state.text}</p>}
    </form>
  );
}
