"use client";

import { useActionState } from "react";
import { inviteUserAction, resetLinkAction, type LinkState } from "./actions";
import CopyBox from "./copy-box";

export function InviteForm({ shops }: { shops: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState<LinkState, FormData>(inviteUserAction, null);
  return (
    <form action={action} className="form">
      <div className="fgrid">
        <label><span>E-mail</span><input name="email" type="email" required autoComplete="off" /></label>
        <label><span>Navn</span><input name="name" autoComplete="off" /></label>
        <label><span>Rolle</span>
          <select name="role" defaultValue="customer" className="sel">
            <option value="customer">Kunde (ser kun valgte shops)</option>
            <option value="admin">Klikspor-administrator (ser alt)</option>
          </select>
        </label>
      </div>
      <fieldset className="shopsel">
        <legend>Shops kunden må se</legend>
        {shops.map((s) => (
          <label key={s.id} className="check"><input type="checkbox" name="shops" value={s.id} /><span>{s.name}</span></label>
        ))}
      </fieldset>
      <div><button className="btn" type="submit" disabled={pending}>{pending ? "Opretter …" : "Opret bruger og lav link"}</button></div>
      {state && !state.ok && <p className="msg bad">{state.error}</p>}
      {state && state.ok && (
        <div className="msg ok">
          Send linket til <b>{state.email}</b>. Det virker i 7 dage og kan kun bruges én gang.
          <CopyBox label="Invitationslink" text={state.link} rows={2} />
        </div>
      )}
    </form>
  );
}

export function ResetLink({ userId, email }: { userId: string; email: string }) {
  const [state, action, pending] = useActionState<LinkState, FormData>(resetLinkAction, null);
  return (
    <div>
      <form action={action}>
        <input type="hidden" name="userId" value={userId} />
        <input type="hidden" name="email" value={email} />
        <button className="btn ghost" type="submit" disabled={pending}>Nyt loginlink</button>
      </form>
      {state?.ok && <CopyBox label={`Link til ${email} (7 dage, én gang)`} text={state.link} rows={2} />}
    </div>
  );
}
