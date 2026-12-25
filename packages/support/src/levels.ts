/**
 * Partner levels (Step 18): the share each upline level gets, as a admin-approved settings section ('ib_level_splits').
 * A level is added one at a time (at most 4) and never removed; 0 % stops paying it. The database checks again.
 */
import type { Query } from '@helogen/identity';

export const MAX_IB_LEVELS = 4;
export const MAX_SHARE_BP = 5000; // 50 % of the partner's commission

const pctText = (bp: number) => `${(bp / 100).toFixed(2).replace(/\.?0+$/, '')} %`;

export function ibLevelSections(q: Query) {
  return {
    ib_level_splits: {
      async clean(raw: Record<string, unknown>) {
        const level = Number(String(raw.level ?? ''));
        if (!Number.isInteger(level) || level < 1 || level > MAX_IB_LEVELS) return `Choose a level from 1 to ${MAX_IB_LEVELS}.`;
        const p = String(raw.percent ?? '').trim();
        if (!/^\d{1,2}(\.\d{1,2})?$/.test(p)) return 'Write the share as a percent, like 10 or 2.5.';
        const [w, f = ''] = p.split('.');
        const bp = Number(w) * 100 + Number(f.padEnd(2, '0'));
        if (bp > MAX_SHARE_BP) return 'The share can be at most 50 %.';
        const rows = await q(`SELECT level, share_bp FROM ib_level_splits ORDER BY level`, []);
        const have = rows.find((r) => Number(r.level) === level);
        if (!have && level !== rows.length + 1) return 'Add levels one at a time.';
        if (have && Number(have.share_bp) === bp) return 'Nothing changed.';
        return {
          rows: [{ level, share_bp: bp } as Record<string, unknown>],
          summary: have ? `Partner level ${level} share: ${pctText(Number(have.share_bp))} → ${pctText(bp)}` : `New partner level ${level} (tree up to ${level + 1} deep), share ${pctText(bp)}`,
        };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const r = rows[0]!;
        const upd = await q(`UPDATE ib_level_splits SET share_bp = $2, request_id = $3 WHERE level = $1 RETURNING level`, [r.level, r.share_bp, requestId]);
        if (!upd.length) await q(`INSERT INTO ib_level_splits (level, share_bp, request_id) VALUES ($1, $2, $3)`, [r.level, r.share_bp, requestId]);
        return { level: r.level };
      },
    },
  };
}
