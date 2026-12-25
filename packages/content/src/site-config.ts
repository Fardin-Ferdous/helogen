/**
 * The published configuration of both sites (look, menus, platform settings, announcements), its drafts, version
 * history and saved looks. Server-side only.
 *
 * Source of truth: the newest row of site_config_versions per (kind, scope). Publishing, restoring and "back to the
 * previous version" each add a row (no row is ever changed), all in one database call that refuses when someone
 * else published in between. The sites read the published set through a 3-second cache (one small read at a time;
 * the last good copy stays if the database is briefly away), so a publish shows within seconds without a restart.
 * Callers check the staff member's permission first; this class checks every value.
 */
import { createHash } from 'node:crypto';
import { checkDesign, SHIPPED_PRESETS, EMPTY_DESIGN, type DesignConfig, type DesignScope } from './design.ts';
import { checkNav, checkSettings, checkBanners, cleanText, EMPTY_NAV, EMPTY_SETTINGS, EMPTY_BANNERS, type NavCatalog, type NavConfig, type PlatformSettings, type BannersConfig } from './menus.ts';
import { checkTrader, EMPTY_TRADER, type TraderConfig } from './trader.ts';
import type { Query } from './service.ts';

export type ConfigKind = 'design' | 'navigation' | 'settings' | 'banners' | 'trader';
export type ConfigScope = DesignScope | 'all';
export interface ConfigTypes { design: DesignConfig; navigation: NavConfig; settings: PlatformSettings; banners: BannersConfig; trader: TraderConfig }
export interface LiveEntry<K extends ConfigKind = ConfigKind> { id: string; data: ConfigTypes[K]; at: Date; by: string }
export interface LiveSet { stamp: string; entries: Partial<Record<`${ConfigKind}:${ConfigScope}`, LiveEntry>> }
export interface VersionRow { id: string; note: string | null; restoredFrom: string | null; at: Date; by: string; byName: string; data: unknown }
export interface PresetRow { id: string; name: string; config: DesignConfig; shipped: boolean; by?: string; at?: Date }
export type Outcome<T = unknown> = { ok: true; value: T } | { ok: false; message: string; errors?: Record<string, string> };

export const SCOPES: Record<ConfigKind, readonly ConfigScope[]> = { design: ['client', 'admin'], navigation: ['client', 'admin'], settings: ['all'], banners: ['all'], trader: ['client'] };
const EMPTY: ConfigTypes = { design: EMPTY_DESIGN, navigation: EMPTY_NAV, settings: EMPTY_SETTINGS, banners: EMPTY_BANNERS, trader: EMPTY_TRADER };
export const CONFIG_MESSAGES = {
  scope: 'This setting does not exist.',
  conflict: 'Someone published a newer version while you were editing. Reload the page and try again.',
  version: 'That version does not exist.',
  note: 'Notes are up to 200 characters, plain text.',
  presetName: 'Preset names are 2-40 characters, plain text.',
  presetTaken: 'A preset with this name already exists.',
  presetGone: 'That preset does not exist.',
  presetShipped: 'Shipped presets cannot be removed.',
  db: 'The settings could not be saved. Try again in a minute.',
} as const;

export class SiteConfigService {
  private cache: { at: number; data: LiveSet } | null = null;
  private loading: Promise<LiveSet> | null = null;
  constructor(private readonly cfg: { query: Query; ttlMs?: number; now?: () => number; navCatalog?: (scope: DesignScope) => NavCatalog | null }) {}
  private get now() { return this.cfg.now?.() ?? Date.now(); }

  /** Checks one configuration of a kind. Menus need the list of entries that exist for that site. */
  check<K extends ConfigKind>(kind: K, scope: ConfigScope, raw: unknown): { ok: true; config: ConfigTypes[K] } | { ok: false; errors: Record<string, string> } {
    if (!SCOPES[kind]?.includes(scope)) return { ok: false, errors: { form: CONFIG_MESSAGES.scope } };
    switch (kind) {
      case 'design': return checkDesign(raw) as never;
      case 'navigation': {
        const cat = this.cfg.navCatalog?.(scope as DesignScope);
        if (!cat) return { ok: false, errors: { form: CONFIG_MESSAGES.scope } };
        return checkNav(raw, cat) as never;
      }
      case 'settings': return checkSettings(raw) as never;
      case 'banners': return checkBanners(raw) as never;
      case 'trader': return checkTrader(raw) as never;
    }
    return { ok: false, errors: { form: CONFIG_MESSAGES.scope } };
  }

  /** Everything published, as the sites need it. Cached for ttlMs; a database error keeps the last good copy. */
  async live(): Promise<LiveSet> {
    if (this.cache && this.now - this.cache.at < (this.cfg.ttlMs ?? 3_000)) return this.cache.data;
    this.loading ??= (async () => {
      try {
        const rows = await this.cfg.query(
          `SELECT DISTINCT ON (kind, scope) id, kind, scope, data, created_by, created_at FROM site_config_versions ORDER BY kind, scope, id DESC`, []);
        const entries: LiveSet['entries'] = {};
        for (const r of rows) {
          const kind = String(r.kind) as ConfigKind, scope = String(r.scope) as ConfigScope;
          const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
          // Checked again on the way out: a row that no longer passes (e.g. a removed menu entry) is skipped, so the
          // site falls back to the shipped look for that part instead of failing.
          const c = this.check(kind, scope, data);
          if (c.ok) entries[`${kind}:${scope}`] = { id: String(r.id), data: c.config, at: new Date(String(r.created_at)), by: String(r.created_by) };
        }
        const stamp = createHash('sha256').update(Object.entries(entries).map(([k, e]) => `${k}=${e!.id}`).sort().join('|')).digest('hex').slice(0, 16);
        const data = { stamp, entries };
        this.cache = { at: this.now, data };
        return data;
      } catch (e) {
        if (this.cache) return this.cache.data;
        throw e;
      } finally { this.loading = null; }
    })();
    return this.loading;
  }
  refresh() { this.cache = null; }

  /** The published configuration of one kind (the shipped one when nothing was published). */
  async get<K extends ConfigKind>(kind: K, scope: ConfigScope): Promise<ConfigTypes[K]> {
    return ((await this.live()).entries[`${kind}:${scope}`]?.data as ConfigTypes[K] | undefined) ?? EMPTY[kind];
  }

  private scopeOk(kind: unknown, scope: unknown): kind is ConfigKind {
    return typeof kind === 'string' && Object.hasOwn(SCOPES, kind) && SCOPES[kind as ConfigKind].includes(scope as ConfigScope);
  }
  private async newest(kind: ConfigKind, scope: ConfigScope) {
    const r = (await this.cfg.query(`SELECT id, data FROM site_config_versions WHERE kind = $1 AND scope = $2 ORDER BY id DESC LIMIT 1`, [kind, scope]))[0];
    return r ? { id: String(r.id), data: typeof r.data === 'string' ? JSON.parse(r.data) : r.data } : null;
  }

  /** The editor's starting point: the draft if there is one, else the published configuration. */
  async editorState<K extends ConfigKind>(kind: K, scope: ConfigScope): Promise<{ published: ConfigTypes[K]; publishedId: string | null; draft: ConfigTypes[K] | null; draftAt: Date | null; draftBy: string | null }> {
    if (!this.scopeOk(kind, scope)) throw new Error(CONFIG_MESSAGES.scope);
    const pub = await this.newest(kind, scope);
    const d = (await this.cfg.query(`SELECT d.data, d.updated_at, s.name FROM site_config_drafts d JOIN staff_users s ON s.id = d.updated_by WHERE d.kind = $1 AND d.scope = $2`, [kind, scope]))[0];
    const pc = pub ? this.check(kind, scope, pub.data) : null;
    const dc = d ? this.check(kind, scope, typeof d.data === 'string' ? JSON.parse(d.data) : d.data) : null;
    return {
      published: (pc?.ok ? pc.config : EMPTY[kind]) as ConfigTypes[K], publishedId: pub?.id ?? null,
      draft: (dc?.ok ? dc.config : null) as ConfigTypes[K] | null, draftAt: d ? new Date(String(d.updated_at)) : null, draftBy: d ? String(d.name) : null,
    };
  }

  async saveDraft(staffId: string, kind: unknown, scope: unknown, raw: unknown): Promise<Outcome<null>> {
    if (!this.scopeOk(kind, scope)) return { ok: false, message: CONFIG_MESSAGES.scope };
    const c = this.check(kind, scope as ConfigScope, raw);
    if (!c.ok) return { ok: false, message: c.errors.form ?? 'Fix the marked settings.', errors: c.errors };
    const base = await this.newest(kind, scope as ConfigScope);
    await this.cfg.query(
      `INSERT INTO site_config_drafts (kind, scope, data, base_id, updated_by) VALUES ($1, $2, $3::jsonb, $4, $5::uuid)
       ON CONFLICT (kind, scope) DO UPDATE SET data = EXCLUDED.data, base_id = EXCLUDED.base_id, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [kind, scope, JSON.stringify(c.config), base?.id ?? null, staffId]);
    return { ok: true, value: null };
  }
  async discardDraft(kind: unknown, scope: unknown): Promise<Outcome<boolean>> {
    if (!this.scopeOk(kind, scope)) return { ok: false, message: CONFIG_MESSAGES.scope };
    const r = await this.cfg.query(`DELETE FROM site_config_drafts WHERE kind = $1 AND scope = $2 RETURNING kind`, [kind, scope]);
    return { ok: true, value: r.length > 0 };
  }

  /**
   * Publishes a configuration. `expected` = the published version id the editor was showing (null = none yet):
   * when someone else published since, nothing is written and the editor must reload.
   */
  async publish(staffId: string, kind: unknown, scope: unknown, raw: unknown, opts: { note?: unknown; expected: string | null; restoredFrom?: string }): Promise<Outcome<{ id: string }>> {
    if (!this.scopeOk(kind, scope)) return { ok: false, message: CONFIG_MESSAGES.scope };
    const c = this.check(kind, scope as ConfigScope, raw);
    if (!c.ok) return { ok: false, message: c.errors.form ?? 'Fix the marked settings.', errors: c.errors };
    let note: string | null = null;
    if (opts.note !== undefined && opts.note !== '') { note = cleanText(opts.note, 200); if (!note) return { ok: false, message: CONFIG_MESSAGES.note }; }
    if (opts.expected !== null && !/^\d{1,18}$/.test(opts.expected)) return { ok: false, message: CONFIG_MESSAGES.conflict };
    try {
      const r = await this.cfg.query(`SELECT site_config_publish($1, $2, $3::jsonb, $4, $5::uuid, $6::bigint, $7::bigint) AS id`,
        [kind, scope, JSON.stringify(c.config), note, staffId, opts.expected, opts.restoredFrom ?? null]);
      this.refresh();
      return { ok: true, value: { id: String(r[0]!.id) } };
    } catch (e) {
      if (/newer version/.test(String((e as Error).message))) return { ok: false, message: CONFIG_MESSAGES.conflict };
      throw e;
    }
  }

  /** Publishes an earlier version again (as a new version that names where it came from). */
  async restore(staffId: string, kind: unknown, scope: unknown, versionId: unknown, expected: string | null): Promise<Outcome<{ id: string }>> {
    if (!this.scopeOk(kind, scope)) return { ok: false, message: CONFIG_MESSAGES.scope };
    if (typeof versionId !== 'string' || !/^\d{1,18}$/.test(versionId)) return { ok: false, message: CONFIG_MESSAGES.version };
    const v = (await this.cfg.query(`SELECT data FROM site_config_versions WHERE id = $1 AND kind = $2 AND scope = $3`, [versionId, kind, scope]))[0];
    if (!v) return { ok: false, message: CONFIG_MESSAGES.version };
    return this.publish(staffId, kind, scope, typeof v.data === 'string' ? JSON.parse(v.data) : v.data, { expected, restoredFrom: versionId, note: `Restored version ${versionId}` });
  }

  /** "Back to the previous version": publishes the one before the newest (or the shipped look when there is none). */
  async previous(staffId: string, kind: unknown, scope: unknown, expected: string | null): Promise<Outcome<{ id: string }>> {
    if (!this.scopeOk(kind, scope)) return { ok: false, message: CONFIG_MESSAGES.scope };
    const rows = await this.cfg.query(`SELECT id FROM site_config_versions WHERE kind = $1 AND scope = $2 ORDER BY id DESC LIMIT 2`, [kind, scope]);
    if (!rows.length) return { ok: false, message: 'Nothing has been published yet.' };
    if (rows.length === 1) return this.publish(staffId, kind, scope, EMPTY[kind], { expected, note: 'Back to the shipped settings' });
    return this.restore(staffId, kind, scope, String(rows[1]!.id), expected);
  }

  async versions(kind: ConfigKind, scope: ConfigScope, limit = 30): Promise<VersionRow[]> {
    if (!this.scopeOk(kind, scope)) return [];
    const rows = await this.cfg.query(
      `SELECT v.id, v.note, v.restored_from, v.created_at, v.created_by, s.name, v.data FROM site_config_versions v JOIN staff_users s ON s.id = v.created_by
       WHERE v.kind = $1 AND v.scope = $2 ORDER BY v.id DESC LIMIT $3`, [kind, scope, Math.min(Math.max(limit, 1), 200)]);
    return rows.map((r) => ({ id: String(r.id), note: r.note == null ? null : String(r.note), restoredFrom: r.restored_from == null ? null : String(r.restored_from),
      at: new Date(String(r.created_at)), by: String(r.created_by), byName: String(r.name), data: typeof r.data === 'string' ? JSON.parse(r.data) : r.data }));
  }

  /* ---------------- Saved looks ---------------- */
  async presets(): Promise<PresetRow[]> {
    const rows = await this.cfg.query(`SELECT id, name, data, created_by, created_at FROM design_presets ORDER BY name`, []);
    const saved: PresetRow[] = [];
    for (const r of rows) {
      const c = checkDesign(typeof r.data === 'string' ? JSON.parse(r.data) : r.data);
      if (c.ok) saved.push({ id: String(r.id), name: String(r.name), config: c.config, shipped: false, by: String(r.created_by), at: new Date(String(r.created_at)) });
    }
    return [...SHIPPED_PRESETS.map((p) => ({ id: p.id, name: p.name, config: p.config, shipped: true })), ...saved];
  }
  async savePreset(staffId: string, name: unknown, raw: unknown): Promise<Outcome<{ id: string }>> {
    const n = cleanText(name, 40);
    if (!n || n.length < 2) return { ok: false, message: CONFIG_MESSAGES.presetName };
    if (SHIPPED_PRESETS.some((p) => p.name.toLowerCase() === n.toLowerCase())) return { ok: false, message: CONFIG_MESSAGES.presetTaken };
    const c = checkDesign(raw);
    if (!c.ok) return { ok: false, message: c.errors.form ?? 'Fix the marked settings.', errors: c.errors };
    const r = await this.cfg.query(`INSERT INTO design_presets (name, data, created_by) VALUES ($1, $2::jsonb, $3::uuid) ON CONFLICT (name) DO NOTHING RETURNING id`, [n, JSON.stringify(c.config), staffId]);
    return r[0] ? { ok: true, value: { id: String(r[0].id) } } : { ok: false, message: CONFIG_MESSAGES.presetTaken };
  }
  async preset(id: unknown): Promise<PresetRow | null> {
    if (typeof id !== 'string') return null;
    return (await this.presets()).find((p) => p.id === id) ?? null;
  }
  async deletePreset(id: unknown): Promise<Outcome<{ name: string }>> {
    if (typeof id !== 'string') return { ok: false, message: CONFIG_MESSAGES.presetGone };
    if (id.startsWith('shipped:')) return { ok: false, message: CONFIG_MESSAGES.presetShipped };
    if (!/^[0-9a-f-]{36}$/.test(id)) return { ok: false, message: CONFIG_MESSAGES.presetGone };
    const r = await this.cfg.query(`DELETE FROM design_presets WHERE id = $1 RETURNING name`, [id]);
    return r[0] ? { ok: true, value: { name: String(r[0].name) } } : { ok: false, message: CONFIG_MESSAGES.presetGone };
  }
}
