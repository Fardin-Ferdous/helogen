'use client';
// A staff page that failed to load: the menu stays, the page says what to do next. Offline gets its own words.
// Nothing about the error is shown or logged here (the server keeps its own log, by digest).
import { useEffect, useState } from 'react';
import { Card, StateView } from '@helogen/ui';

export default function StaffError({ retry }: { error: unknown; retry: () => void }) {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const check = () => setOffline(!navigator.onLine);
    check();
    window.addEventListener('online', check);
    window.addEventListener('offline', check);
    return () => { window.removeEventListener('online', check); window.removeEventListener('offline', check); };
  }, []);
  return <Card><StateView state={offline ? 'offline' : 'error'} onRetry={() => retry()} /></Card>;
}
