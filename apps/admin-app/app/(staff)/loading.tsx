// Shown at once while the next staff page loads (the menu and the top bar stay in place), the same as the trader
// dashboard's loading screen.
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
