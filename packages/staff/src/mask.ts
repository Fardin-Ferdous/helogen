/** Masking for support staff: enough to recognise a customer on a call, not enough to misuse the data. */
export function maskEmail(email: string): string {
  const [user = '', domain = ''] = email.split('@');
  return `${user.slice(0, 2)}${'•'.repeat(Math.max(2, Math.min(6, user.length - 2)))}@${domain}`;
}
export function maskName(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((w) => `${[...w][0] ?? ''}${'•'.repeat(Math.min(6, Math.max(2, [...w].length - 1)))}`).join(' ');
}
export function maskPhone(phone: string): string {
  return phone.length > 6 ? `${phone.slice(0, 4)}${'•'.repeat(phone.length - 7)}${phone.slice(-3)}` : '•••';
}
