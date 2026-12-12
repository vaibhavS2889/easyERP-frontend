import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, Field, PageHeader, Tabs } from '../components/ui';
import { ErpError, PLAN_LIMITS, uid, updateConfig } from '../lib/engine';
import { money } from '../lib/format';
import type { ApprovalRule, CustomEntity, CustomField, NumberKey, Role } from '../lib/types';
import { useStore } from '../store';

const ENTITY_LABEL: Record<CustomEntity, string> = { item: 'Item', customer: 'Customer', vendor: 'Vendor', salesOrder: 'Sales order', purchaseOrder: 'Purchase order' };

export default function Customise() {
  const [tab, setTab] = useState<'fields' | 'rules' | 'print' | 'numbering'>('fields');
  return (
    <>
      <PageHeader title="Customise" sub="Configuration and metadata changes made by the customer's administrator — no code, safe across upgrades" />
      <div className="levels">
        {[
          ['1', 'Configuration', 'Settings, roles, numbering', true],
          ['2', 'Metadata', 'Custom fields, print formats', true],
          ['3', 'Workflow & rules', 'Approval chains, limits', true],
          ['4', 'Extension', 'Custom screens on extension points', false],
          ['5', 'Bespoke', 'Scoped and quoted separately', false],
        ].map(([n, t, d, here]) => (
          <div key={n as string} className={here ? 'level on' : 'level'}>
            <span className="level-n">{n}</span><strong>{t}</strong><span className="muted small">{d}</span>
            <span className="small">{here ? 'Self-service here' : 'Our team · Release 2+'}</span>
          </div>
        ))}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'fields', label: 'Custom fields' }, { key: 'rules', label: 'Approval rules' }, { key: 'print', label: 'Print template' }, { key: 'numbering', label: 'Document numbering' }]} />
      {tab === 'fields' && <Fields />}
      {tab === 'rules' && <Rules />}
      {tab === 'print' && <PrintTpl />}
      {tab === 'numbering' && <Numbering />}
    </>
  );
}

function Fields() {
  const { s, act } = useStore();
  const limit = PLAN_LIMITS[s.company.plan].customFields;
  const [f, setF] = useState<CustomField>({ id: '', entity: 'item', key: '', label: '', type: 'text', options: [], required: false });
  const [opts, setOpts] = useState('');
  const add = () => act((x) => updateConfig(x, `Added custom field “${f.label}” on ${ENTITY_LABEL[f.entity]}`, (d) => {
    if (!f.label.trim()) throw new ErpError('Label is required.');
    if (d.customFields.length >= limit) throw new ErpError(`${d.company.plan} plan allows ${limit} custom fields.`);
    const key = f.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (d.customFields.some((c) => c.entity === f.entity && c.key === key)) throw new ErpError('A field with that name already exists.');
    const options = opts.split(',').map((o) => o.trim()).filter(Boolean);
    if (f.type === 'select' && options.length < 2) throw new ErpError('Give at least two comma-separated options.');
    d.customFields.push({ ...f, id: uid('cf'), key, options });
  }), 'Field added — it now appears on the form and in lists') && (setF({ ...f, label: '', required: false }), setOpts(''));

  return (
    <div className="grid-2-1">
      <Card title={`Fields (${s.customFields.length} of ${limit} on ${s.company.plan})`}>
        <table className="compact">
          <thead><tr><th>Record</th><th>Label</th><th>Type</th><th>Required</th><th /></tr></thead>
          <tbody>
            {s.customFields.map((c) => (
              <tr key={c.id}>
                <td>{ENTITY_LABEL[c.entity]}</td><td><strong>{c.label}</strong><div className="muted small">{c.key}</div></td>
                <td>{c.type}{c.type === 'select' && <div className="muted small">{c.options.join(', ')}</div>}</td>
                <td>{c.required ? 'Yes' : 'No'}</td>
                <td><button className="link small" onClick={() => act((x) => updateConfig(x, `Removed custom field “${c.label}”`, (d) => { d.customFields = d.customFields.filter((y) => y.id !== c.id); }), 'Field removed. Stored values are kept.')}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="Add a field">
        <Field label="Record"><select value={f.entity} onChange={(e) => setF({ ...f, entity: e.target.value as CustomEntity })}>{Object.entries(ENTITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Label"><input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="e.g. Heat number, Thickness (mm)" /></Field>
        <Field label="Type"><select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as CustomField['type'] })}>{['text', 'number', 'date', 'select'].map((t) => <option key={t}>{t}</option>)}</select></Field>
        {f.type === 'select' && <Field label="Options (comma-separated)"><input value={opts} onChange={(e) => setOpts(e.target.value)} /></Field>}
        <label className="check"><input type="checkbox" checked={f.required} onChange={(e) => setF({ ...f, required: e.target.checked })} /> Required</label>
        <div className="form-actions"><button className="btn primary" onClick={add}>Add field</button></div>
      </Card>
    </div>
  );
}

function Rules() {
  const { s, act } = useStore();
  const limit = PLAN_LIMITS[s.company.plan].approvalRules;
  const [r, setR] = useState<ApprovalRule>({ id: '', doc: 'purchase', minAmount: 100000, approverRole: 'Owner' });
  return (
    <div className="grid-2-1">
      <Card title={`Rules (${s.approvalRules.length} of ${limit} on ${s.company.plan})`}>
        <p className="muted small">When a document's total (incl. GST) reaches the threshold it waits for the named role. The highest matching rule applies. Owner can always approve.</p>
        <table className="compact">
          <thead><tr><th>Document</th><th className="num">From amount</th><th>Approver</th><th /></tr></thead>
          <tbody>{s.approvalRules.map((x) => (
            <tr key={x.id}><td>{x.doc === 'sales' ? 'Sales order' : 'Purchase order'}</td><td className="num">{money(x.minAmount)}</td><td>{x.approverRole}</td>
              <td><button className="link small" onClick={() => act((d) => updateConfig(d, 'Removed approval rule', (y) => { y.approvalRules = y.approvalRules.filter((z) => z.id !== x.id); }), 'Rule removed')}>Remove</button></td></tr>
          ))}</tbody>
        </table>
      </Card>
      <Card title="Add a rule">
        <Field label="Document"><select value={r.doc} onChange={(e) => setR({ ...r, doc: e.target.value as ApprovalRule['doc'] })}><option value="purchase">Purchase order</option><option value="sales">Sales order</option></select></Field>
        <Field label="From amount (₹, incl. GST)"><input type="number" value={r.minAmount} onChange={(e) => setR({ ...r, minAmount: Number(e.target.value) })} /></Field>
        <Field label="Approver role"><select value={r.approverRole} onChange={(e) => setR({ ...r, approverRole: e.target.value as Role })}>{['Owner', 'Accountant', 'Sales', 'Store'].map((x) => <option key={x}>{x}</option>)}</select></Field>
        <div className="form-actions"><button className="btn primary" onClick={() => act((d) => updateConfig(d, `Added approval rule: ${r.doc} ≥ ₹${r.minAmount} → ${r.approverRole}`, (y) => {
          if (y.approvalRules.length >= limit) throw new ErpError(`${y.company.plan} plan allows ${limit} approval rule(s). Upgrade in Settings.`);
          y.approvalRules.push({ ...r, id: uid('ar') });
        }), 'Rule added')}>Add rule</button></div>
      </Card>
    </div>
  );
}

function PrintTpl() {
  const { s, act } = useStore();
  const [p, setP] = useState(s.print);
  const sample = s.invoices[0];
  return (
    <div className="grid-2-1">
      <Card title="Invoice template">
        <div className="grid-2">
          <Field label="Accent colour"><input type="color" value={p.accent} onChange={(e) => setP({ ...p, accent: e.target.value })} /></Field>
          <label className="check"><input type="checkbox" checked={p.showHsn} onChange={(e) => setP({ ...p, showHsn: e.target.checked })} /> Show HSN summary</label>
        </div>
        <Field label="Bank details"><input value={p.bank} onChange={(e) => setP({ ...p, bank: e.target.value })} /></Field>
        <Field label="Terms & conditions"><textarea rows={4} value={p.terms} onChange={(e) => setP({ ...p, terms: e.target.value })} /></Field>
        <Field label="Footer"><input value={p.footer} onChange={(e) => setP({ ...p, footer: e.target.value })} /></Field>
        <div className="form-actions">
          {sample && <Link className="btn ghost" to={`/sales/invoice/${sample.id}/print`}>Preview on {sample.no}</Link>}
          <button className="btn primary" onClick={() => act((x) => updateConfig(x, 'Updated invoice template', (d) => { d.print = p; }), 'Template saved')}>Save template</button>
        </div>
      </Card>
      <Card title="Preview">
        <div className="mini-invoice" style={{ borderTopColor: p.accent }}>
          <div style={{ color: p.accent, fontWeight: 700 }}>TAX INVOICE</div>
          <div className="muted small">{s.company.name} · GSTIN {s.company.gstin}</div>
          <div className="mini-lines"><span /><span /><span /></div>
          <pre className="small">{p.terms}</pre>
          <div className="muted small">{p.bank}</div>
          <div className="muted small">{p.footer}</div>
        </div>
      </Card>
    </div>
  );
}

function Numbering() {
  const { s, act } = useStore();
  const [n, setN] = useState(s.numbering);
  const labels: Record<NumberKey, string> = { salesOrder: 'Sales order', invoice: 'Tax invoice', purchaseOrder: 'Purchase order', bill: 'Vendor bill', receipt: 'Receipt', payment: 'Payment' };
  return (
    <Card title="Document numbering">
      <table className="compact">
        <thead><tr><th>Document</th><th>Prefix</th><th>Next number</th><th>Next will be</th></tr></thead>
        <tbody>{(Object.keys(labels) as NumberKey[]).map((k) => (
          <tr key={k}><td>{labels[k]}</td>
            <td><input value={n[k].prefix} onChange={(e) => setN({ ...n, [k]: { ...n[k], prefix: e.target.value } })} /></td>
            <td>{n[k].next}</td>
            <td><code>{n[k].prefix}{String(n[k].next).padStart(4, '0')}</code></td></tr>
        ))}</tbody>
      </table>
      <p className="muted small">Counters cannot be moved back, so GST invoice numbers stay unique and sequential within the financial year.</p>
      <div className="form-actions"><button className="btn primary" onClick={() => act((x) => updateConfig(x, 'Updated numbering prefixes', (d) => { (Object.keys(n) as NumberKey[]).forEach((k) => { d.numbering[k].prefix = n[k].prefix; }); }), 'Numbering saved')}>Save</button></div>
    </Card>
  );
}
