'use server';
// Language and trading-terminal switches (no theme switch: dark only). Public (works before sign-in): these are only
// display choices, and setPreference stores nothing but known values (known
// languages, "ask"/"web"/"desktop").
import { setPreference, type PrefKind } from '@/lib/session';

export async function setPrefAction(kind: PrefKind, value: string): Promise<void> {
  if (kind !== 'locale' && kind !== 'terminal') return;
  await setPreference(kind, value);
}
