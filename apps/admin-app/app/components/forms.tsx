'use client';
// One small form wrapper for every back-office action: shows the result, keeps buttons from double-posting.
import { createContext, startTransition, useActionState, useContext, useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { Banner, Button } from '@helogen/ui';
import type { AdminState } from '../actions';

const Pending = createContext<boolean>(false);

export function Submit({ children, variant = 'primary', name, value }: { children: string; variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; name?: string; value?: string }) {
  const status = useFormStatus();
  const fromForm = useContext<boolean>(Pending);
  const pending = status.pending || fromForm;
  return <Button type="submit" variant={variant} loading={pending} name={name} value={value}>{children}</Button>;
}

export function ActionForm({ action, children, className = 'stack', resetOnOk = false }: { action: (s: AdminState, fd: FormData) => Promise<AdminState>; children: ReactNode; className?: string; resetOnOk?: boolean }) {
  const [state, run, pending] = useActionState(action, {} as AdminState);
  const ref = useRef<HTMLFormElement>(null);
  // Typed text (an answer, a PIN) is cleared once the action worked, so it cannot be sent twice by mistake.
  useEffect(() => { if (resetOnOk && state.ok) ref.current?.reset(); }, [state, resetOnOk]);
  // Sent by hand (not <form action>), so React does not empty the form when the server refuses it: the typed text
  // stays for the staff member to fix. The pressed button's name/value (e.g. Approve or Reject) is sent too.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return; // no double posting
    const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    startTransition(() => run(fd));
  };
  return (
    <Pending.Provider value={pending}>
      <form ref={ref} onSubmit={submit} className={className} noValidate>
        {state.message ? <Banner tone={state.ok ? 'success' : 'error'} title={state.message}>{state.link ? <code className="break">{state.link}</code> : null}{state.open && /^\/[a-z]/.test(state.open.href) ? <p><a className="h-btn h-btn--primary h-btn--md" href={state.open.href}>{state.open.label}</a></p> : null}</Banner> : null}
        {children}
      </form>
    </Pending.Provider>
  );
}
