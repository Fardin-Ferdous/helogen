/** f****3@gmail.com: first and last letter of the name part only (Settings > Security, owner 2026-12-13). */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '****';
  const name = email.slice(0, at);
  return `${name[0]}****${name.length > 1 ? name[name.length - 1] : ''}${email.slice(at)}`;
}
