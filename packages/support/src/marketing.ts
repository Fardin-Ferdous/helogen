/**
 * Partner marketing tools (Step 21).
 *  - Staff add banners (PNG, JPEG, WebP; at most 900 KB, virus-checked by the admin app; the file type is read from its bytes, never from its name or
 *    the browser) and ad texts; partners download them. Staff archive, never delete. Audited.
 *  - Partners make tracking links /r/<code> (10 random letters and digits, up to 50 active). A click is counted per
 *    campaign, day and visitor, where the visitor is a keyed hash of the IP address and the day: no IP is stored.
 *  - A new customer who signs up within the hour after a click, with that partner's code, counts for the campaign
 *    (the database checks the code and the time).
 *  - Partners see only numbers (clicks, visitors, signups), never who.
 */
import { createHmac, randomBytes } from 'node:crypto';
import type { Query } from '@helogen/identity';
import { isUuid } from './repo.ts';

export const MARKETING = { maxBannerBytes: 900_000, maxCampaigns: 50, cookieDays: 30 } as const;
export const CAMPAIGN_CODE = /^[a-z0-9]{10}$/;
export type BannerMime = 'image/png' | 'image/jpeg' | 'image/webp';

/** Reads the type and size of an image from its bytes. null = not a PNG, JPEG or WebP we accept. */
export function imageInfo(b: Uint8Array): { mime: BannerMime; width: number; height: number } | null {
  const u16be = (i: number) => (b[i]! << 8) | b[i + 1]!;
  const u16le = (i: number) => b[i]! | (b[i + 1]! << 8);
  const u24le = (i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
  const u32be = (i: number) => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
  const ok = (w: number, h: number) => w >= 1 && h >= 1 && w <= 4000 && h <= 4000;
  if (b.length < 100) return null;
  // PNG: signature, then IHDR first.
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v) && String.fromCharCode(...b.slice(12, 16)) === 'IHDR') {
    const w = u32be(16), h = u32be(20);
    return ok(w, h) ? { mime: 'image/png', width: w, height: h } : null;
  }
  // JPEG: walk the segments to a start-of-frame marker.
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1]!;
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = u16be(i + 2);
      if (len < 2) return null;
      if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) {
        const h = u16be(i + 5), w = u16be(i + 7);
        return ok(w, h) ? { mime: 'image/jpeg', width: w, height: h } : null;
      }
      i += 2 + len;
    }
    return null;
  }
  // WebP: RIFF....WEBP then VP8 / VP8L / VP8X.
  if (String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') {
    const chunk = String.fromCharCode(...b.slice(12, 16));
    let w = 0, h = 0;
    if (chunk === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) { w = u16le(26) & 0x3fff; h = u16le(28) & 0x3fff; }
    else if (chunk === 'VP8L' && b[20] === 0x2f) { const v = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24); w = (v & 0x3fff) + 1; h = ((v >>> 14) & 0x3fff) + 1; }
    else if (chunk === 'VP8X') { w = u24le(24) + 1; h = u24le(27) + 1; }
    return ok(w, h) ? { mime: 'image/webp', width: w, height: h } : null;
  }
  return null;
}

const cleanLine = (v: unknown, min: number, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim().replace(/\s+/g, ' ');
  return t.length >= min && t.length <= max && !/[<>\p{Cc}‪-‮⁦-⁩]/u.test(t) ? t : null;
};
const cleanText = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\r\n/g, '\n').trim();
  return t.length >= 2 && t.length <= 2000 && !/[<>\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/.test(t) ? t : null;
};

export interface AssetView { id: string; kind: 'banner' | 'text'; title: string; body: string | null; mime: string | null; width: number | null; height: number | null; bytes: number | null; status: 'active' | 'archived'; createdAt: Date }
export interface CampaignView { id: string; name: string; code: string; status: 'active' | 'archived'; createdAt: Date; clicks: number; visitors: number; signups: number; depositors: number }
export interface StaffCampaignView extends CampaignView { partnerId: string }

export interface MarketingConfig {
  query: Query;
  /** Key for the visitor hash (derived from a vault secret). */
  clickKey: string;
  audit?: (staffId: string, action: string, target: string, details?: Record<string, unknown>) => Promise<unknown>;
  /** Makes sure the partner has their invite code (links send visitors to sign up with it). */
  inviteCode: (userId: string) => Promise<string>;
  now?: () => Date;
}

export class MarketingService {
  constructor(private readonly cfg: MarketingConfig) {
    if (cfg.clickKey.length < 32) throw new Error('the click key must be at least 32 characters');
  }
  private get q() { return this.cfg.query; }

  /* ---------------- staff: materials ---------------- */
  async addText(staff: { id: string }, raw: { title?: unknown; body?: unknown }): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
    const title = cleanLine(raw.title, 2, 80);
    if (!title) return { ok: false, message: 'Write a title of 2 to 80 characters.' };
    const body = cleanText(raw.body);
    if (!body) return { ok: false, message: 'Write the text, 2 to 2,000 characters, without < or >.' };
    const id = String((await this.q(`INSERT INTO marketing_assets (kind, title, body, created_by) VALUES ('text', $1, $2, $3) RETURNING id`, [title, body, staff.id]))[0]!.id);
    await this.cfg.audit?.(staff.id, 'marketing.asset_added', id, { kind: 'text', title });
    return { ok: true, id };
  }
  async addBanner(staff: { id: string }, raw: { title?: unknown; bytes?: Uint8Array | null }): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
    const title = cleanLine(raw.title, 2, 80);
    if (!title) return { ok: false, message: 'Write a title of 2 to 80 characters.' };
    const b = raw.bytes;
    if (!b || !b.length) return { ok: false, message: 'Choose an image file.' };
    if (b.length > MARKETING.maxBannerBytes) return { ok: false, message: 'The image can be at most 900 KB.' };
    const info = imageInfo(b);
    if (!info) return { ok: false, message: 'Use a PNG, JPEG or WebP image up to 4000 × 4000 pixels.' };
    const id = String((await this.q(`INSERT INTO marketing_assets (kind, title, mime, data, width, height, created_by) VALUES ('banner', $1, $2, $3, $4, $5, $6) RETURNING id`,
      [title, info.mime, Buffer.from(b), info.width, info.height, staff.id]))[0]!.id);
    await this.cfg.audit?.(staff.id, 'marketing.asset_added', id, { kind: 'banner', title, mime: info.mime, bytes: b.length });
    return { ok: true, id };
  }
  async archiveAsset(staff: { id: string }, id: unknown): Promise<boolean> {
    if (typeof id !== 'string' || !isUuid(id)) return false;
    const r = await this.q(`UPDATE marketing_assets SET status = 'archived', archived_by = $2, archived_at = now() WHERE id = $1 AND status = 'active' RETURNING id`, [id, staff.id]);
    if (r.length) await this.cfg.audit?.(staff.id, 'marketing.asset_archived', id);
    return r.length === 1;
  }
  async assets(opts: { activeOnly: boolean }): Promise<AssetView[]> {
    return (await this.q(
      `SELECT id, kind, title, body, mime, width, height, octet_length(data) AS bytes, status, created_at FROM marketing_assets
       ${opts.activeOnly ? "WHERE status = 'active'" : ''} ORDER BY status, created_at DESC LIMIT 300`, [])).map((r) => ({
      id: String(r.id), kind: r.kind as AssetView['kind'], title: String(r.title), body: (r.body as string) ?? null, mime: (r.mime as string) ?? null,
      width: r.width === null ? null : Number(r.width), height: r.height === null ? null : Number(r.height), bytes: r.bytes === null ? null : Number(r.bytes),
      status: r.status as AssetView['status'], createdAt: new Date(String(r.created_at)),
    }));
  }
  /** The file of an active banner (for active partners) or any banner (for staff). */
  async bannerFile(id: unknown, opts: { includeArchived: boolean }): Promise<{ mime: BannerMime; data: Buffer; title: string } | null> {
    if (typeof id !== 'string' || !isUuid(id)) return null;
    const r = (await this.q(`SELECT mime, data, title FROM marketing_assets WHERE id = $1 AND kind = 'banner' ${opts.includeArchived ? '' : "AND status = 'active'"}`, [id]))[0];
    return r ? { mime: r.mime as BannerMime, data: Buffer.from(r.data as Uint8Array), title: String(r.title) } : null;
  }

  /* ---------------- partners: campaigns ---------------- */
  async createCampaign(partnerId: string, raw: { name?: unknown }): Promise<{ ok: true; code: string } | { ok: false; error: 'name' | 'limit' | 'partner' | 'busy'; message: string }> {
    const name = cleanLine(raw.name, 2, 60);
    if (!name) return { ok: false, error: 'name', message: 'Write a name of 2 to 60 characters.' };
    await this.cfg.inviteCode(partnerId);
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 3; i++) {
      const code = Array.from(randomBytes(10), (x) => alphabet[x % 36]).join('');
      try {
        await this.q(`INSERT INTO campaigns (partner_id, name, code) VALUES ($1, $2, $3)`, [partnerId, name, code]);
        return { ok: true, code };
      } catch (e) {
        const m = String((e as Error).message);
        if (/campaign_limit/.test(m)) return { ok: false, error: 'limit', message: `You can have up to ${MARKETING.maxCampaigns} active links. Archive one first.` };
        if (/active partner/.test(m)) return { ok: false, error: 'partner', message: 'Only active partners can add links.' };
        if (!/campaigns_code_key|duplicate key/.test(m)) throw e;
      }
    }
    return { ok: false, error: 'busy', message: 'Please try again.' };
  }
  async archiveCampaign(partnerId: string, id: unknown): Promise<boolean> {
    if (typeof id !== 'string' || !isUuid(id)) return false;
    return (await this.q(`UPDATE campaigns SET status = 'archived', archived_at = now() WHERE id = $1 AND partner_id = $2 AND status = 'active' RETURNING id`, [id, partnerId])).length === 1;
  }
  private static readonly STATS = `
    (SELECT coalesce(sum(k.clicks), 0) FROM campaign_clicks k WHERE k.campaign_id = c.id)::bigint AS clicks,
    (SELECT count(*) FROM campaign_clicks k WHERE k.campaign_id = c.id)::bigint AS visitors,
    (SELECT count(*) FROM campaign_signups s WHERE s.campaign_id = c.id)::bigint AS signups,
    (SELECT count(*) FROM campaign_signups s WHERE s.campaign_id = c.id
       AND EXISTS (SELECT 1 FROM deposits d WHERE d.user_id = s.user_id AND d.status = 'confirmed'))::bigint AS depositors`;
  private static view(r: Record<string, unknown>): CampaignView {
    return { id: String(r.id), name: String(r.name), code: String(r.code), status: r.status as CampaignView['status'], createdAt: new Date(String(r.created_at)),
      clicks: Number(r.clicks), visitors: Number(r.visitors), signups: Number(r.signups), depositors: Number(r.depositors) };
  }
  async campaigns(partnerId: string): Promise<CampaignView[]> {
    if (!isUuid(partnerId)) return [];
    return (await this.q(`SELECT c.id, c.name, c.code, c.status, c.created_at, ${MarketingService.STATS} FROM campaigns c WHERE c.partner_id = $1
                          ORDER BY c.status, c.created_at DESC LIMIT 200`, [partnerId])).map(MarketingService.view);
  }
  async allCampaigns(): Promise<StaffCampaignView[]> {
    return (await this.q(`SELECT c.id, c.partner_id, c.name, c.code, c.status, c.created_at, ${MarketingService.STATS} FROM campaigns c
                          ORDER BY c.status, c.created_at DESC LIMIT 500`, [])).map((r) => ({ ...MarketingService.view(r), partnerId: String(r.partner_id) }));
  }

  /* ---------------- public: clicks and signups ---------------- */
  /** The visitor id for today: a keyed hash of the IP and the day (no IP is kept). */
  visitor(ip: string | null, day: string): string {
    return createHmac('sha256', this.cfg.clickKey).update(`${day}|${ip ?? 'unknown'}`).digest('hex');
  }
  /** Counts a click and returns the partner's code for the sign-up page, or null for an unknown or closed link. */
  async click(code: unknown, ip: string | null): Promise<{ partnerCode: string; campaignCode: string } | null> {
    if (typeof code !== 'string' || !CAMPAIGN_CODE.test(code)) return null;
    const c = (await this.q(
      `SELECT c.id, rc.code AS partner_code FROM campaigns c JOIN partners p ON p.user_id = c.partner_id AND p.status = 'active'
       JOIN referral_codes rc ON rc.user_id = c.partner_id WHERE c.code = $1 AND c.status = 'active'`, [code]))[0];
    if (!c) return null;
    const day = (this.cfg.now?.() ?? new Date()).toISOString().slice(0, 10);
    await this.q(`INSERT INTO campaign_clicks (campaign_id, day, visitor) VALUES ($1, $2, $3)
                  ON CONFLICT (campaign_id, day, visitor) DO UPDATE SET clicks = least(campaign_clicks.clicks + 1, 1000000)`, [String(c.id), day, this.visitor(ip, day)]);
    return { partnerCode: String(c.partner_code), campaignCode: code };
  }
  /** After an email sign-up: counts the new customer for the campaign whose link they came from (database checks it). */
  async signup(user: { email?: string; id?: string }, campaignCode: unknown): Promise<boolean> {
    if (typeof campaignCode !== 'string' || !CAMPAIGN_CODE.test(campaignCode)) return false;
    const who = user.id && isUuid(user.id) ? { col: 'u.id', v: user.id } : user.email ? { col: 'u.email', v: user.email.trim().toLowerCase() } : null;
    if (!who) return false;
    try {
      return (await this.q(
        `INSERT INTO campaign_signups (user_id, campaign_id)
         SELECT u.id, c.id FROM users u, campaigns c JOIN referral_codes rc ON rc.user_id = c.partner_id
         WHERE ${who.col} = $1 AND c.code = $2 AND u.partner_code = rc.code AND u.created_at > now() - interval '1 hour'
         ON CONFLICT (user_id) DO NOTHING RETURNING user_id`, [who.v, campaignCode])).length === 1;
    } catch (e) {
      if (/campaign signup needs/.test(String((e as Error).message))) return false;
      throw e;
    }
  }
}
