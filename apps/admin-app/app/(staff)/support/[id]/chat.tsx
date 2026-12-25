'use client';
// Staff side of a live chat: new customer messages appear every 3 seconds.
import { useEffect, useRef, useState } from 'react';
import { useUI } from '@helogen/ui';
import { staffChatPoll } from '../../../support-actions';

interface Msg { id: number; author: string; internal: boolean; body: string; at: string }

export function LiveThread({ ticketId, initial, live }: { ticketId: string; initial: Msg[]; live: boolean }) {
  const { t } = useUI();
  const [msgs, setMsgs] = useState<Msg[]>(initial);
  const last = useRef(initial.at(-1)?.id ?? 0);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      const r = await staffChatPoll(ticketId, last.current).catch(() => null);
      if (r?.messages.length) { last.current = r.messages.at(-1)!.id; setMsgs((m) => [...m, ...r.messages.filter((x) => !m.some((y) => y.id === x.id))]); }
    }, 3_000);
    return () => clearInterval(id);
  }, [live, ticketId]);
  return (
    <ol className="thread" aria-live="polite">
      {msgs.map((m) => (
        <li key={m.id} className={`thread__msg${m.author === 'staff' ? ' thread__msg--me' : ''}${m.internal ? ' thread__msg--note' : ''}`}>
          <div className="small"><strong>{m.internal ? 'Staff note (customer cannot see)' : m.author === 'staff' ? t('sup.team') : 'Customer'}</strong> · {m.at.slice(0, 16).replace('T', ' ')} UTC</div>
          <div className="thread__body">{m.body}</div>
        </li>
      ))}
    </ol>
  );
}
