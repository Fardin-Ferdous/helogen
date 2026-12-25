import type { Metadata } from 'next';
import { Banner, t } from '@helogen/ui';
import { liveContent } from '@/lib/content';
import { env } from '@/lib/env';
import { portalName } from '@/lib/session';
import { StaffAuth } from '../components/staff-auth';
import { KeySignIn, DevLink, PasswordSignIn } from './keys';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  await liveContent();
  const dev = env.ADMIN_DEV_LOGIN && env.NODE_ENV !== 'production';
  const portal = await portalName();
  return (
    <StaffAuth>
        <h1>Sign in</h1>
        <p className="muted">{portal ? `Helogen ${portal}` : `${t('en', 'brand.admin')} panel`}. Staff only. Every action is recorded.</p>
        {q.expired ? <Banner tone="error" title="That sign-in link is not valid any more." /> : null}
        {q.portal ? <Banner tone="error" title="This account cannot use this portal. Use your own portal." /> : null}
        {dev ? <PasswordSignIn /> : null}
        {dev ? <p className="staff-auth__or"><span>or</span></p> : null}
        <KeySignIn secondary={dev} />
        {dev ? <details><summary className="small">Test sign-in link (for test robots)</summary><DevLink /></details> : null}
    </StaffAuth>
  );
}
