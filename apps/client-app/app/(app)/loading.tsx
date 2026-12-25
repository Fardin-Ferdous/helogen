// Shown at once while the next signed-in page loads (menu, top bar and the 3D Earth stay in place). Next.js also
// prefetches this, so a click changes the screen straight away instead of waiting for the server.
import { Card, StateView } from '@helogen/ui';

export default function Loading() {
  return (
    <div className="page page-wait">
      <header className="page__head">
        <span className="h-skeleton page-wait__title" aria-hidden="true" />
        <span className="h-skeleton page-wait__lead" aria-hidden="true" />
      </header>
      <Card><StateView state="loading" skeletonRows={6} /></Card>
    </div>
  );
}
