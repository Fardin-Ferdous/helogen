/**
 * SMS for phone verification codes (OTP).
 *
 * BulkSmsBdSender: bulksmsbd.net, a common Bangladesh SMS gateway (paid per SMS). The API key and the approved
 * sender id come from the environment (SMS_API_KEY, SMS_SENDER_ID); they are never logged. The phone number and
 * the code are sent only to the gateway over HTTPS, with a 5-second timeout. Any other gateway can be added as
 * another PhoneSender without touching the verification rules.
 */
import type { PhoneSender } from './service.ts';

export class BulkSmsBdSender implements PhoneSender {
  constructor(private readonly cfg: { apiKey: string; senderId: string; fetchImpl?: typeof fetch; endpoint?: string }) {
    if (cfg.apiKey.length < 8) throw new Error('SMS_API_KEY looks wrong');
    if (!/^[A-Za-z0-9]{3,15}$/.test(cfg.senderId)) throw new Error('SMS_SENDER_ID must be 3-15 letters or numbers');
  }
  async send(to: string, text: string): Promise<void> {
    // The gateway wants Bangladesh numbers as 8801XXXXXXXXX (no plus sign).
    const number = to.replace(/^\+/, '');
    if (!/^8801\d{9}$/.test(number)) throw new Error('This SMS gateway sends to Bangladesh mobile numbers only');
    const body = new URLSearchParams({ api_key: this.cfg.apiKey, type: 'text', number, senderid: this.cfg.senderId, message: text });
    const res = await (this.cfg.fetchImpl ?? fetch)(this.cfg.endpoint ?? 'https://bulksmsbd.net/api/smsapi', {
      method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(5_000), redirect: 'error',
    });
    const reply = (await res.json().catch(() => null)) as { response_code?: number } | null;
    if (!res.ok || reply?.response_code !== 202) throw new Error(`SMS gateway refused the message (code ${reply?.response_code ?? res.status})`);
  }
}
