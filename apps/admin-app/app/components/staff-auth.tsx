// The staff sign-in pages (sign in, test sign-in, key registration, no access) in the trader sign-in's split card,
// in the slate look of the staff panel (owner, 2026-12-15): the green panel with the white Helogen wordmark from
// brand/logo/helogen-final (unchanged), and the form on a slate panel.
import type { ReactNode } from 'react';

export function StaffAuth({ children }: { children: ReactNode }) {
  return (
    <main className="slate-page staff-auth">
      <div className="staff-auth__card">
        <section className="staff-auth__panel" aria-label="Helogen staff panel">
          <img className="staff-auth__logo" src="/brand/helogen-logo-white.svg" alt="Helogen" width={220} height={58} />
          <p className="staff-auth__sub">One place to run the whole trader side.</p>
          <ul className="staff-auth__points">
            <li>Every action is recorded in the audit log.</li>
            <li>Sensitive changes wait for an admin.</li>
            <li>Customer details stay hidden unless your role needs them.</li>
          </ul>
        </section>
        <section className="staff-auth__form stack">{children}</section>
      </div>
    </main>
  );
}
