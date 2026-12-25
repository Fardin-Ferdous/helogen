'use server';
// Support actions: tickets, chat and the support PIN. Each checks the signed-in user itself.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { t, type MessageKey } from '@helogen/ui';
import { requireUser, currentLocale } from '@/lib/session';
import { identity } from '@/lib/identity';
import { supportServices } from '@/lib/support';

export interface SupportState { ok?: boolean; message?: string; code?: string; values?: Record<string, string> }
export interface ChatMessage { id: number; author: 'customer' | 'staff' | 'system'; body: string; at: string }
const str = (fd: FormData, k: string, max = 100) => String(fd.get(k) ?? '').slice(0, max);
const err = async (code: string, values?: Record<string, string>): Promise<SupportState> => ({ ok: false, code, message: t(await currentLocale(), `sup.err.${code}` as MessageKey), values });

export async function openTicketAction(_prev: SupportState, fd: FormData): Promise<SupportState> {
  const { user } = await requireUser();
  const s = await supportServices();
  if (!s) return err('unavailable');
  const values = { category: str(fd, 'category', 20), subject: str(fd, 'subject', 200), message: str(fd, 'message', 5000) };
  const r = await s.support.openTicket({ userId: user.id }, values);
  if (!r.ok) return err(r.error, values);
  revalidatePath('/support');
  redirect(`/support/${r.ticket.id}`);
}

export async function replyAction(_prev: SupportState, fd: FormData): Promise<SupportState> {
  const { user } = await requireUser();
  const s = await supportServices();
  if (!s) return err('unavailable');
  const id = str(fd, 'id', 40);
  const r = await s.support.reply({ userId: user.id }, id, str(fd, 'message', 5000));
  if (!r.ok) return err(r.error, { message: str(fd, 'message', 5000) });
  revalidatePath(`/support/${id}`);
  return { ok: true };
}

export async function closeTicketAction(fd: FormData): Promise<void> {
  const { user } = await requireUser();
  const s = await supportServices();
  const id = str(fd, 'id', 40);
  if (s) await s.support.closeTicket({ userId: user.id }, id);
  revalidatePath('/support');
  redirect(`/support/${encodeURIComponent(id)}`);
}

/** Live chat: send one message (starts a chat when none is open). */
export async function chatSendAction(text: string): Promise<SupportState> {
  const { user } = await requireUser();
  const s = await supportServices();
  if (!s) return err('unavailable');
  const r = await s.support.chatSend({ userId: user.id }, typeof text === 'string' ? text.slice(0, 1_200) : '');
  return r.ok ? { ok: true } : err(r.error);
}

/** Live chat: messages newer than `afterId` (the chat window asks every few seconds). */
export async function chatPollAction(afterId: number): Promise<{ open: boolean; messages: ChatMessage[] }> {
  const { user } = await requireUser();
  const s = await supportServices();
  if (!s) return { open: false, messages: [] };
  const c = await s.support.chatPoll({ userId: user.id }, Number.isSafeInteger(afterId) ? afterId : 0);
  if (c === 'limited') return { open: true, messages: [] }; // asked too often: answer nothing new this time
  if (!c) return { open: false, messages: [] };
  return { open: true, messages: c.messages.map((m) => ({ id: m.id, author: m.author, body: m.body, at: m.createdAt.toISOString() })) };
}

export async function endChatAction(): Promise<void> {
  const { user } = await requireUser();
  const s = await supportServices();
  const c = s ? await s.support.chat({ userId: user.id }) : null;
  if (s && c) await s.support.closeTicket({ userId: user.id }, c.ticket.id);
  revalidatePath('/support/chat');
}

/** Support PIN: needs a fresh "confirm it is you" (same as other security changes). */
export async function setPinAction(_prev: SupportState, fd: FormData): Promise<SupportState> {
  const sess = await requireUser();
  const s = await supportServices();
  if (!s) return err('unavailable');
  const fresh = (await identity()).hasRecentReauth(sess.session);
  const r = await s.support.setPin({ userId: sess.user.id }, str(fd, 'pin', 10), str(fd, 'confirm', 10), fresh);
  if (!r.ok) return err(r.error);
  revalidatePath('/security');
  return { ok: true, message: t(await currentLocale(), 'sup.pin.saved') };
}
