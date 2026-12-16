"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { enterDemoAction, signInAction, signUpAction, type AuthFormState } from "@/lib/auth/actions";

function Submit({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="lg" className="w-full" disabled={pending}>
      {pending ? "One moment…" : children}
    </Button>
  );
}

function Notice({ state }: { state: AuthFormState }) {
  if (!state) return null;
  if (state.error)
    return (
      <p role="alert" className="rounded-xl bg-danger/15 px-4 py-3 text-sm text-danger">
        {state.error}
      </p>
    );
  if (state.message)
    return <p className="rounded-xl bg-success/15 px-4 py-3 text-sm text-success">{state.message}</p>;
  return null;
}

export function SignInForm({ next }: { next?: string }) {
  const [state, action] = useActionState(signInAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next ?? ""} />
      <Field label="Email" htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label="Password" htmlFor="password">
        <Input id="password" name="password" type="password" autoComplete="current-password" required minLength={8} />
      </Field>
      <Notice state={state} />
      <Submit>Sign in</Submit>
      <p className="text-center text-sm text-ink-muted">
        New here?{" "}
        <Link className="text-accent hover:underline" href="/signup">
          Create an account
        </Link>
      </p>
    </form>
  );
}

export function SignUpForm() {
  const [state, action] = useActionState(signUpAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <Field label="Display name" htmlFor="displayName" hint="Shown in your stories. You can change it later.">
        <Input id="displayName" name="displayName" required maxLength={60} autoComplete="nickname" />
      </Field>
      <Field label="Email" htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label="Password" htmlFor="password" hint="At least 8 characters.">
        <Input id="password" name="password" type="password" autoComplete="new-password" required minLength={8} />
      </Field>
      <Notice state={state} />
      <Submit>Create account</Submit>
      <p className="text-center text-sm text-ink-muted">
        Already have one?{" "}
        <Link className="text-accent hover:underline" href="/login">
          Sign in
        </Link>
      </p>
    </form>
  );
}

export function DemoEntryForm({ next }: { next?: string }) {
  return (
    <form action={enterDemoAction} className="space-y-4">
      <input type="hidden" name="next" value={next ?? ""} />
      <Field label="What should the characters call you?" htmlFor="displayName">
        <Input id="displayName" name="displayName" defaultValue="Traveler" maxLength={60} required />
      </Field>
      <Submit>Enter demo</Submit>
    </form>
  );
}
