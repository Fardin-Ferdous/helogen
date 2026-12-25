import type { Metadata } from 'next';
import { StaffAuth } from '../components/staff-auth';

export const metadata: Metadata = { title: 'No access' };

export default function Denied() {
  return (
    <StaffAuth>
      <h1>No access</h1>
      <p className="muted">Your role does not include this page. Ask an admin if you need it.</p>
      <a className="h-btn h-btn--secondary h-btn--lg" href="/">Back to overview</a>
    </StaffAuth>
  );
}
