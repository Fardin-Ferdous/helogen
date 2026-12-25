import type { Metadata } from 'next';
import { StaffAuth } from '../../components/staff-auth';
import { EnrollButton } from '../../login/keys';

export const metadata: Metadata = { title: 'Register your security key' };

export default async function EnrollPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <StaffAuth>
      <h1>Register your security key</h1>
      <p className="muted">Plug in your hardware security key and touch it when asked. Synced phone or cloud passkeys are not accepted for staff.</p>
      <EnrollButton token={token.slice(0, 100)} />
    </StaffAuth>
  );
}
