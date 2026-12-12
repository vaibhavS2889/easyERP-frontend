import { useState } from 'react';
import { Badge, Card, DataTable, PageHeader, Tabs } from '../components/ui';
import { canDecide, currentUser, decideApproval, item, party } from '../lib/engine';
import { money } from '../lib/format';
import type { Approval } from '../lib/types';
import { useStore } from '../store';

export default function Approvals() {
  const { s, act, notify } = useStore();
  const [tab, setTab] = useState<'mine' | 'all'>('mine');
  const [comment, setComment] = useState<Record<string, string>>({});
  const role = currentUser(s).role;
  const pending = s.approvals.filter((a) => a.status === 'Pending');
  const mine = pending.filter((a) => canDecide(s, a));

  const docOf = (a: Approval) => (a.doc === 'sales' ? s.salesOrders.find((o) => o.id === a.docId) : s.purchaseOrders.find((o) => o.id === a.docId));
  const partyOf = (a: Approval) => {
    const d = docOf(a);
    return d ? party(s, 'customerId' in d ? d.customerId : d.vendorId)?.name : '';
  };

  return (
    <>
      <PageHeader title="Approvals" sub={`Rules are set in Customise. You are acting as ${role}.`} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'mine', label: 'Waiting for me', count: mine.length }, { key: 'all', label: 'History', count: s.approvals.length }]} />
      {tab === 'mine' && (
        <div className="approval-list">
          {!mine.length && <Card><p className="muted">Nothing waiting for you. {pending.length ? `${pending.length} item(s) are waiting for another role.` : ''}</p></Card>}
          {mine.map((a) => {
            const d = docOf(a)!;
            return (
              <Card key={a.id}>
                <div className="row between">
                  <div>
                    <div className="muted small">{a.doc === 'sales' ? 'Sales order' : 'Purchase order'} · raised by {a.requestedBy}</div>
                    <h3>{a.docNo} · {partyOf(a)}</h3>
                    <div className="big">{money(a.amount)}</div>
                    <div className="muted small">Rule: {a.doc} documents from {money(s.approvalRules.find((r) => r.id === a.ruleId)?.minAmount ?? 0)} need {a.approverRole}</div>
                  </div>
                  <ul className="muted small plain">{d.lines.map((l, i) => <li key={i}>{item(s, l.itemId)?.name} × {l.qty} @ {money(l.rate)}</li>)}</ul>
                </div>
                <div className="row gap">
                  <input className="grow" placeholder="Comment (optional, required to reject)" value={comment[a.id] ?? ''} onChange={(e) => setComment({ ...comment, [a.id]: e.target.value })} />
                  <button className="btn danger" onClick={() => {
                    if (!(comment[a.id] ?? '').trim()) return notify('Add a comment to reject.', 'error');
                    act((x) => decideApproval(x, a.id, false, comment[a.id]), `${a.docNo} rejected`);
                  }}>Reject</button>
                  <button className="btn primary" onClick={() => act((x) => decideApproval(x, a.id, true, comment[a.id] ?? ''), `${a.docNo} approved`)}>Approve</button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {tab === 'all' && (
        <DataTable<Approval> rows={s.approvals} search={(a) => `${a.docNo} ${a.status} ${a.requestedBy} ${a.decidedBy ?? ''}`}
          columns={[
            { key: 'doc', label: 'Document', render: (a) => <strong>{a.docNo}</strong>, sort: (a) => a.docNo },
            { key: 'p', label: 'Party', render: partyOf },
            { key: 'amt', label: 'Amount', align: 'right', render: (a) => money(a.amount), sort: (a) => a.amount },
            { key: 'by', label: 'Requested by', render: (a) => a.requestedBy },
            { key: 'ap', label: 'Approver', render: (a) => a.decidedBy ?? `${a.approverRole} (pending)` },
            { key: 'c', label: 'Comment', render: (a) => a.comment ?? '' },
            { key: 'st', label: 'Status', render: (a) => <Badge status={a.status} />, sort: (a) => a.status },
          ]} />
      )}
    </>
  );
}
