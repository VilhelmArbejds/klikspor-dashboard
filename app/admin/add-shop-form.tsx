"use client";

import { useActionState } from "react";
import { addShopAction, type AddState } from "./actions";

export default function AddShopForm() {
  const [state, action, pending] = useActionState<AddState, FormData>(addShopAction, null);
  return (
    <form action={action} className="form">
      <div className="fgrid">
        <label>
          <span>Shopify-domæne</span>
          <input name="platformDomain" placeholder="xxx.myshopify.com" required autoComplete="off" />
          <small>Står i Shopify-admin: admin.shopify.com/store/<b>xxx</b> → under Indstillinger → Domæner.</small>
        </label>
        <label>
          <span>Navn (valgfrit)</span>
          <input name="name" placeholder="Hentes fra Shopify" autoComplete="off" />
        </label>
        <label>
          <span>Client ID</span>
          <input name="clientId" required autoComplete="off" />
        </label>
        <label>
          <span>Client secret</span>
          <input name="clientSecret" type="password" required autoComplete="new-password" />
          <small>Gemmes krypteret. Vises aldrig igen.</small>
        </label>
      </div>
      <label className="check">
        <input type="checkbox" name="deriveVat" />
        <span>Shoppen beregner ikke moms i Shopify (Klikspor trækker 25 % ud)</span>
      </label>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <button type="submit" className="btn" disabled={pending}>{pending ? "Forbinder og henter ordrer …" : "Tilføj shop"}</button>
        {pending && <span className="muted small">Det tager typisk 10-60 sekunder.</span>}
      </div>
      {state && !state.ok && <p className="msg bad">{state.error}</p>}
      {state && state.ok && (
        <div className="msg ok">
          <b>{state.result.name} er tilføjet</b> ({state.result.shopId}). {state.result.orders} ordrer hentet,{" "}
          {state.result.reconNote ? "afstemning mod Shopify ikke mulig: " + state.result.reconNote
            : state.result.reconDiffs.length ? `afviger på ${state.result.reconDiffs.length} dage` : "ordrer og nettosalg passer med Shopify"}.
          {state.result.missingScopes.length > 0 && <> Mangler anbefalet adgang: {state.result.missingScopes.join(", ")}.</>}
          <br />Næste skridt: installer pixel og theme-snippet fra shoppens kort nedenfor.
        </div>
      )}
    </form>
  );
}
