import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { env } from '@/lib/env';
import { devSignInAction } from '../../actions';
import { Submit } from '../../components/forms';
import { StaffAuth } from '../../components/staff-auth';

export const metadata: Metadata = { title: 'Test sign-in' };

/** Development only. The link only shows a button: signing in needs a deliberate press (no sign-in on mere page load). */
export default async function DevSignIn({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(env.ADMIN_DEV_LOGIN && env.NODE_ENV !== 'production')) notFound();
  const token = String((await searchParams).token ?? '').slice(0, 100);
  return (
    <StaffAuth>
      <h1>Test sign-in</h1>
      <p className="muted">Development only. In production staff use a security key.</p>
      <form action={devSignInAction}>
        <input type="hidden" name="token" value={token} />
        <Submit>Sign in</Submit>
      </form>
    </StaffAuth>
  );
}
