import { DataTable, PageHeader } from '../components/ui';
import { downloadCsv } from '../lib/export';
import type { AuditEntry } from '../lib/types';
import { useStore } from '../store';

export default function Audit() {
  const { s } = useStore();
  return (
    <>
      <PageHeader title="Audit trail" sub="Every create, approval, posting and configuration change, with who did it and when">
        <button className="btn ghost" onClick={() => downloadCsv('audit-trail.csv', ['Time', 'User', 'Role', 'Action', 'Reference'], s.audit.map((a) => [a.ts, a.user, a.role, a.action, a.ref]))}>Export CSV</button>
      </PageHeader>
      <DataTable<AuditEntry> rows={s.audit} pageSize={25} search={(a) => `${a.user} ${a.role} ${a.action} ${a.ref}`}
        columns={[
          { key: 'ts', label: 'When', render: (a) => new Date(a.ts).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }), sort: (a) => a.ts },
          { key: 'u', label: 'User', render: (a) => a.user, sort: (a) => a.user },
          { key: 'r', label: 'Role', render: (a) => a.role, sort: (a) => a.role },
          { key: 'a', label: 'Action', render: (a) => a.action },
          { key: 'ref', label: 'Reference', render: (a) => <strong>{a.ref}</strong> },
        ]} />
    </>
  );
}
