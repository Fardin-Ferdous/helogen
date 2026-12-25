'use client';
// Support forms and the live chat window. The server checks everything again.
import { useActionState, useEffect, useRef, useState, useTransition, type FormEvent, type ChangeEvent, type KeyboardEvent } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, TextField, SelectField, Banner, useUI, formatDateTime } from '@helogen/ui';
import { openTicketAction, replyAction, chatSendAction, chatPollAction, setPinAction, type SupportState, type ChatMessage } from './actions';

function Submit({ children, variant }: { children: string; variant?: 'primary' | 'secondary' | 'danger' }) {
  const { pending } = useFormStatus();
  return <Button type="submit" size="lg" variant={variant} loading={pending}>{children}</Button>;
}
const CATEGORIES = ['account', 'deposit', 'withdrawal', 'verification', 'trading', 'copy', 'partner', 'other'] as const;

export function NewTicketForm({ category }: { category?: string }) {
  const { t } = useUI();
  const [s, action] = useActionState(openTicketAction, {} as SupportState);
  const v = s.values ?? {};
  return (
    <form action={action} className="stack" noValidate key={JSON.stringify(v) + (s.message ?? '')}>
      {s.message ? <Banner tone="error" title={s.message} /> : null}
      <SelectField label={t('sup.category')} name="category" defaultValue={v.category || (CATEGORIES.includes(category as never) ? category : 'other')} options={CATEGORIES.map((c) => ({ value: c, label: t(`sup.cat.${c}`) }))} />
      <TextField label={t('sup.subject')} name="subject" maxLength={120} required defaultValue={v.subject} />
      <label className="h-field">
        <span className="h-field__label">{t('sup.message')}</span>
        <textarea className="h-input h-textarea" name="message" rows={7} maxLength={4000} required defaultValue={v.message} aria-label={t('sup.message')} />
        <span className="h-field__hint">{t('sup.privacyHint')}</span>
      </label>
      <div><Submit>{t('sup.send')}</Submit></div>
    </form>
  );
}

export function ReplyForm({ id }: { id: string }) {
  const { t } = useUI();
  const [s, action] = useActionState(replyAction, {} as SupportState);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (s.ok) ref.current?.reset(); }, [s]);
  return (
    <form ref={ref} action={action} className="stack" noValidate>
      {s.message && !s.ok ? <Banner tone="error" title={s.message} /> : null}
      <input type="hidden" name="id" value={id} />
      <label className="h-field">
        <span className="h-field__label">{t('sup.reply')}</span>
        <textarea className="h-input h-textarea" name="message" rows={4} maxLength={4000} required defaultValue={s.ok ? '' : s.values?.message} aria-label={t('sup.reply')} />
      </label>
      <div><Submit>{t('sup.send')}</Submit></div>
    </form>
  );
}

export function CloseTicketForm({ id, action }: { id: string; action: (fd: FormData) => Promise<void> }) {
  const { t } = useUI();
  return (
    <form action={action} onSubmit={(e: FormEvent<HTMLFormElement>) => { if (!window.confirm(t('sup.closeConfirm'))) e.preventDefault(); }}>
      <input type="hidden" name="id" value={id} />
      <Submit variant="secondary">{t('sup.close')}</Submit>
    </form>
  );
}

/** Live chat: sends, and asks the server for new messages every 3 seconds (while the tab is visible). */
export function ChatBox({ initial, open: initiallyOpen, end }: { initial: ChatMessage[]; open: boolean; end: () => Promise<void> }) {
  const { t, locale } = useUI();
  const [messages, setMessages] = useState<ChatMessage[]>(initial);
  const [open, setOpen] = useState(initiallyOpen);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const last = useRef(initial.at(-1)?.id ?? 0);
  const list = useRef<HTMLOListElement>(null);

  const poll = async () => {
    const r = await chatPollAction(last.current);
    setOpen(r.open);
    if (r.messages.length) {
      last.current = r.messages.at(-1)!.id;
      setMessages((m) => [...m, ...r.messages.filter((x) => !m.some((y) => y.id === x.id))]);
    }
  };
  useEffect(() => {
    const id = setInterval(() => { if (document.visibilityState === 'visible') void poll().catch(() => undefined); }, 3_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => { list.current?.lastElementChild?.scrollIntoView({ block: 'nearest' }); }, [messages.length]);

  const send = (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    start(async () => {
      const r = await chatSendAction(body);
      if (r.ok) { setText(''); setError(null); await poll(); } else setError(r.message ?? t('sup.err.unavailable'));
    });
  };
  return (
    <div className="chat">
      <ol className="chat__list" ref={list} aria-live="polite" aria-label={t('sup.chat.title')}>
        {!messages.length ? <li className="chat__empty small">{t('sup.chat.empty')}</li> : null}
        {messages.map((m) => (
          <li key={m.id} className={`chat__msg chat__msg--${m.author === 'customer' ? 'me' : 'them'}`}>
            <span className="chat__who">{m.author === 'customer' ? t('sup.you') : t('sup.team')}</span>
            <span className="chat__body">{m.body}</span>
            <time className="chat__time" dateTime={m.at}>{formatDateTime(new Date(m.at), { locale })}</time>
          </li>
        ))}
      </ol>
      {error ? <Banner tone="error" title={error} /> : null}
      <form className="chat__form" onSubmit={send}>
        <label className="sr-only" htmlFor="chat-text">{t('sup.message')}</label>
        <textarea id="chat-text" className="h-input h-textarea" rows={2} maxLength={1000} value={text} onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setText(e.target.value)}
          onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey) send(e); }} placeholder={t('sup.chat.placeholder')} />
        <Button type="submit" size="lg" loading={pending}>{t('sup.send')}</Button>
      </form>
      {open ? <form action={async () => { await end(); setOpen(false); setMessages([]); last.current = 0; }}><button type="submit" className="h-btn h-btn--ghost h-btn--md">{t('sup.chat.end')}</button></form> : null}
    </div>
  );
}

export function PinForm({ isSet }: { isSet: boolean }) {
  const { t } = useUI();
  const [s, action] = useActionState(setPinAction, {} as SupportState);
  return (
    <form action={action} className="stack" noValidate key={s.ok ? 'done' : s.message ?? ''}>
      {s.message ? <Banner tone={s.ok ? 'success' : 'error'} title={s.message} /> : null}
      <div className="grid-2">
        <TextField label={t(isSet ? 'sup.pin.new' : 'sup.pin.label')} name="pin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} numeric hint={t('sup.pin.hint')} />
        <TextField label={t('sup.pin.confirm')} name="confirm" type="password" inputMode="numeric" autoComplete="off" maxLength={6} numeric />
      </div>
      <div><Submit>{t(isSet ? 'sup.pin.change' : 'sup.pin.set')}</Submit></div>
    </form>
  );
}
