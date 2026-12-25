'use client';
// "Read more" on the green panel of the split sign-in card (flag auth.split_card, owner 2026-12-15): opens the four
// short promises (NID check, secure sign-in, money, insight) under the line, and hides them again.
import { useId, useState } from 'react';

export function SplitMore({ more, less, points }: { more: string; less: string; points: string[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button type="button" className="auth-split__more" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{open ? less : more}</button>
      <ul id={id} className="auth-split__points" hidden={!open}>
        {points.map((p) => <li key={p}>{p}</li>)}
      </ul>
    </>
  );
}
