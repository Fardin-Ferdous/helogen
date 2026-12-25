// Published versions of a setting (who, when, note) with Restore buttons for staff who may publish it.
import { Card, StatusPill } from '@helogen/ui';
import type { VersionRow, ConfigKind, ConfigScope } from '@helogen/content';
import { restoreFormAction } from '../site-config-actions';

export function ConfigHistory({ kind, scope, versions, canRestore }: { kind: ConfigKind; scope: ConfigScope; versions: VersionRow[]; canRestore: boolean }) {
  const live = versions[0]?.id ?? '';
  return (
    <Card title="Version history">
      {!versions.length ? <p className="small">Nothing published yet: the shipped settings are in use.</p> : (
        <table className="tbl">
          <thead><tr><th>Version</th><th>Published</th><th>By</th><th>Note</th><th /></tr></thead>
          <tbody>{versions.map((v, i) => (
            <tr key={v.id}>
              <td className="num">{v.id}{i === 0 ? <> <StatusPill tone="success">live</StatusPill></> : null}</td>
              <td className="small nowrap">{v.at.toLocaleString('en-GB')}</td>
              <td className="small">{v.byName}</td>
              <td className="small">{v.note ?? (v.restoredFrom ? `Restored ${v.restoredFrom}` : '')}</td>
              <td>{canRestore && i > 0 ? (
                <form action={restoreFormAction}>
                  <input type="hidden" name="kind" value={kind} /><input type="hidden" name="scope" value={scope} />
                  <input type="hidden" name="version" value={v.id} /><input type="hidden" name="expected" value={live} />
                  <button type="submit" className="h-btn h-btn--ghost h-btn--md">Restore</button>
                </form>
              ) : null}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Card>
  );
}
