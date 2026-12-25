'use client';
// The customer's round profile photo on My accounts (flag profile.photo, owner 2026-12-13: big and round like a
// GitHub profile, with "Edit profile" under it). Edit profile opens a dialog to choose, save or remove the photo.
// The browser draws the chosen picture into a 512 px square JPEG first (so camera data such as location is not
// sent, and the upload stays small); the server checks the bytes again and keeps only the customer's own photo.
import { AVATAR_EVENT } from './avatar-event';
import { useId, useRef, useState } from 'react';
import { Banner, useUI } from '@helogen/ui';

const SIDE = 512;
const MAX_INPUT = 15 * 1024 * 1024;
const MAX_UPLOAD = 200 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** A centred square of the picture, as a JPEG under 200 KB (tries lower quality until it fits). */
async function squareJpeg(file: File): Promise<Blob | null> {
  const bmp = await createImageBitmap(file);
  try {
    const side = Math.min(bmp.width, bmp.height);
    const out = Math.max(64, Math.min(SIDE, side));
    const c = document.createElement('canvas');
    c.width = c.height = out;
    const x = c.getContext('2d');
    if (!x) return null;
    x.fillStyle = '#000';
    x.fillRect(0, 0, out, out);
    x.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, out, out);
    for (const q of [0.88, 0.78, 0.66, 0.5]) {
      const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', q));
      if (b && b.size <= MAX_UPLOAD) return b;
    }
    return null;
  } finally { bmp.close(); }
}

/** No photo yet: the usual grey person on a light grey disc (owner's sample, 2026-12-13). */
function Person() {
  return (
    <svg className="pphoto__none" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="38" r="17" />
      <path d="M14 106c1-26 16-42 36-42s35 16 36 42z" />
    </svg>
  );
}

/** `compact`: the small row on Settings (photo on the left, Change photo next to it; owner 2026-12-15). */
export function ProfilePhoto({ startVersion, compact = false }: { startVersion: number | null; compact?: boolean }) {
  const { t } = useUI();
  const dlg = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [version, setVersion] = useState<number | null>(startVersion);
  const [preview, setPreview] = useState<{ url: string; blob: Blob } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const src = version ? `/api/avatar?v=${version}` : null;
  const clearPreview = () => { if (preview) URL.revokeObjectURL(preview.url); setPreview(null); };
  const open = () => { setMsg(null); clearPreview(); dlg.current?.showModal(); };
  const close = () => { clearPreview(); dlg.current?.close(); };

  const pick = async (f: File | undefined) => {
    setMsg(null);
    if (!f) return;
    if (!TYPES.includes(f.type)) return setMsg({ tone: 'error', text: t('prof.photo.err.type') });
    if (f.size > MAX_INPUT) return setMsg({ tone: 'error', text: t('prof.photo.err.big') });
    try {
      const blob = await squareJpeg(f);
      if (!blob) return setMsg({ tone: 'error', text: t('prof.photo.err.type') });
      clearPreview();
      setPreview({ url: URL.createObjectURL(blob), blob });
    } catch { setMsg({ tone: 'error', text: t('prof.photo.err.type') }); }
  };

  const send = async (method: 'POST' | 'DELETE') => {
    setBusy(true); setMsg(null);
    try {
      let body: FormData | undefined;
      if (method === 'POST') {
        if (!preview) return;
        body = new FormData();
        body.append('photo', preview.blob, 'photo.jpg');
      }
      const r = await fetch('/api/avatar', { method, body, credentials: 'same-origin' });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; version?: number; problem?: string };
      if (!r.ok || !j.ok) {
        const key = j.problem === 'rate' ? 'prof.photo.err.rate' : j.problem === 'type' || j.problem === 'size' ? 'prof.photo.err.type' : j.problem === 'too_big' ? 'prof.photo.err.big' : 'prof.photo.err.server';
        setMsg({ tone: 'error', text: t(key) });
        return;
      }
      clearPreview();
      const next = method === 'POST' ? (j.version ?? Date.now()) : null;
      setVersion(next);
      window.dispatchEvent(new CustomEvent(AVATAR_EVENT, { detail: next }));
      setMsg({ tone: 'success', text: t(method === 'POST' ? 'prof.photo.saved' : 'prof.photo.removed') });
    } catch { setMsg({ tone: 'error', text: t('prof.photo.err.server') }); }
    finally { setBusy(false); }
  };

  const face = (url: string | null, cls: string) => (
    <span className={cls}>{url ? <img src={url} alt={t('prof.photo.alt')} width={SIDE} height={SIDE} decoding="async" /> : <Person />}</span>
  );

  return (
    <div className={compact ? 'pphoto pphoto--row' : 'pphoto'}>
      {face(src, 'pphoto__face')}
      <button type="button" className="h-btn h-btn--secondary h-btn--md pphoto__edit" aria-haspopup="dialog" onClick={open}>{t(compact ? 'prof.photo.change' : 'prof.edit')}</button>
      <dialog ref={dlg} className="tc" aria-labelledby={titleId} onClick={(e) => { if (e.target === dlg.current) close(); }}>
        <div className="tc__box">
          <div className="tc__head">
            <h2 id={titleId}>{t('prof.photo.title')}</h2>
            <button type="button" className="h-iconbtn" aria-label={t('prof.photo.close')} onClick={close}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <p className="small tc__lead">{t('prof.photo.lead')}</p>
          <div className="pphoto__preview">{face(preview?.url ?? src, 'pphoto__face pphoto__face--md')}</div>
          {msg ? <Banner tone={msg.tone} title={msg.text} /> : null}
          <input ref={input} type="file" accept={TYPES.join(',')} hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
          <div className="pphoto__actions">
            <button type="button" className="h-btn h-btn--secondary h-btn--md" disabled={busy} onClick={() => input.current?.click()}>{t('prof.photo.choose')}</button>
            <button type="button" className="h-btn h-btn--primary h-btn--md" disabled={busy || !preview} aria-busy={busy} onClick={() => void send('POST')}>{busy ? t('prof.photo.saving') : t('prof.photo.save')}</button>
            {version && !preview ? <button type="button" className="h-btn h-btn--ghost h-btn--md" disabled={busy} onClick={() => void send('DELETE')}>{t('prof.photo.remove')}</button> : null}
          </div>
        </div>
      </dialog>
    </div>
  );
}
