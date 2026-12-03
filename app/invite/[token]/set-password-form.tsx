"use client";

import { useActionState } from "react";
import { setPasswordAction, type FormState } from "../../login/actions";

export default function SetPasswordForm({ token, email }: { token: string; email: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(setPasswordAction, null);
  return (
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <input type="email" name="email" value={email} autoComplete="username" readOnly hidden />
      <label>Ny adgangskode (mindst 10 tegn)<input name="password" type="password" autoComplete="new-password" minLength={10} required autoFocus /></label>
      <label>Gentag adgangskoden<input name="password2" type="password" autoComplete="new-password" minLength={10} required /></label>
      {state?.error && <p className="err" role="alert">{state.error}</p>}
      <button type="submit" disabled={pending}>{pending ? "Gemmer …" : "Gem og log ind"}</button>
    </form>
  );
}
