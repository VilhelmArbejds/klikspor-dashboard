"use client";

import { useActionState } from "react";
import { loginAction, type FormState } from "./actions";

export default function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(loginAction, null);
  return (
    <form action={action}>
      <input type="hidden" name="next" value={next} />
      <label>E-mail<input name="email" type="email" autoComplete="username" required autoFocus /></label>
      <label>Adgangskode<input name="password" type="password" autoComplete="current-password" required /></label>
      {state?.error && <p className="err" role="alert">{state.error}</p>}
      <button type="submit" disabled={pending}>{pending ? "Logger ind …" : "Log ind"}</button>
    </form>
  );
}
