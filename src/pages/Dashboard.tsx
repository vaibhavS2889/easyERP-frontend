import { Link } from 'react-router-dom';
import { GroupedBars, RankBars } from '../components/charts';
import { Badge, Card, PageHeader, Stat } from '../components/ui';
import { aging, avgCost, balances, currentUser, onHand, outstanding, party, profitAndLoss, stockValue } from '../lib/engine';
import { addDays, compact, fmtDate, money, monthKey, monthLabel, qty, round2, today } from '../lib/format';
import { useStore } from '../store';

const BLUE = '#257de0';
const ORANGE = '#f47230';

export default function Dashboard() {
  const { s } = useStore();
  const now = today();
  const user = currentUser(s);

  // Last 6 months, oldest first.
  const months: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now + 'T00:00:00');
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    months.push(d.toISOString().slice(0, 7));
  }
  const byMonth = (docs: { date: string; taxable: number }[]) =>
    months.map((m) => round2(docs.filter((d) => monthKey(d.date) === m).reduce((a, d) => a + d.taxable, 0)));
  const sales = byMonth(s.invoices);
  const purchases = byMonth(s.bills);
  // Month to date vs the same number of days last month, so a part-month is compared fairly.
  const day = Number(now.slice(8, 10));
  const sumTaxable = (from: string, to: string) => round2(s.invoices.filter((i) => i.date >= from && i.date <= to).reduce((a, i) => a + i.taxable, 0));
  const thisM = sumTaxable(months[5] + '-01', now);
  const lastM = sumTaxable(months[4] + '-01', `${months[4]}-${String(day).padStart(2, '0')}`);
  const change = lastM ? ((thisM - lastM) / lastM) * 100 : 0;

  const bal = balances(s);
  const cash = bal['Bank'] + bal['Cash'];
  const ar = outstanding(s.invoices);
  const overdue = round2(s.invoices.filter((i) => i.dueDate < now).reduce((a, i) => a + i.total - i.paid, 0));
  const ap = outstanding(s.bills);
  const apDue7 = round2(s.bills.filter((b) => b.total > b.paid && b.dueDate <= addDays(now, 7)).reduce((a, b) => a + b.total - b.paid, 0));
  const pnl = profitAndLoss(s, addDays(now, -29), now);
  const margin = pnl.income ? (pnl.profit / pnl.income) * 100 : 0;

  const ageing = aging(s.invoices, now);
  const lowStock = s.items
    .map((it) => ({ it, q: onHand(s, it.id) }))
    .filter((x) => x.q < x.it.reorderLevel)
    .sort((a, b) => a.q / a.it.reorderLevel - b.q / b.it.reorderLevel);

  const custTotals: Record<string, number> = {};
  const since = addDays(now, -182);
  for (const i of s.invoices) if (i.date >= since) custTotals[i.customerId] = (custTotals[i.customerId] ?? 0) + i.taxable;
  const top = Object.entries(custTotals).sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([id, v]) => ({ label: party(s, id)?.name ?? id, value: round2(v) }));

  const todo = [
    { label: 'Approvals waiting', n: s.approvals.filter((a) => a.status === 'Pending').length, to: '/approvals' },
    { label: 'Quotations to confirm', n: s.salesOrders.filter((o) => o.status === 'Quotation').length, to: '/sales' },
    { label: 'Orders to deliver', n: s.salesOrders.filter((o) => o.status === 'Confirmed').length, to: '/sales' },
    { label: 'Deliveries to invoice', n: s.salesOrders.filter((o) => o.status === 'Delivered').length, to: '/sales' },
    { label: 'Requisitions to submit', n: s.purchaseOrders.filter((o) => o.status === 'Requisition').length, to: '/purchase' },
    { label: 'POs awaiting goods', n: s.purchaseOrders.filter((o) => o.status === 'Approved').length, to: '/purchase' },
    { label: 'Goods received, not billed', n: s.purchaseOrders.filter((o) => o.status === 'Received').length, to: '/purchase' },
  ];

  return (
    <>
      <PageHeader title={`Good ${new Date().getHours() < 12 ? 'morning' : 'afternoon'}, ${user.name.split(' ')[0]}`} sub={`${s.company.name} · ${s.company.industry} · ${s.company.state}`} />

      <div className="stats">
        <Stat label="Sales month to date (excl. GST)" value={compact(thisM)} sub={<span className={change >= 0 ? 'text-good' : 'text-bad'}>{change >= 0 ? '▲' : '▼'} {Math.abs(change).toFixed(0)}% vs first {day} days of last month</span>} />
        <Stat label="Receivables" value={compact(ar)} sub={<span className={overdue ? 'text-bad' : ''}>{compact(overdue)} overdue</span>} />
        <Stat label="Payables" value={compact(ap)} sub={`${compact(apDue7)} due within 7 days`} />
        <Stat label="Cash & bank" value={compact(cash)} sub="from the ledger" />
        <Stat label="Stock value" value={compact(stockValue(s))} sub={<span className={lowStock.length ? 'text-bad' : ''}>{lowStock.length} item{lowStock.length === 1 ? '' : 's'} below reorder level</span>} />
        <Stat label="Profit, last 30 days" value={compact(pnl.profit)} sub={`${margin.toFixed(1)}% net margin`} />
      </div>

      <div className="grid-dash">
        <Card title="Sales and purchases by month" className="span-2">
          <p className="muted small">Taxable value, excluding GST. Monthly sales went from {compact(sales[0])} in {monthLabel(months[0])} to {compact(sales[4])} in {monthLabel(months[4])}; {monthLabel(months[5])} is month to date.</p>
          <GroupedBars label="Monthly sales and purchases" categories={months.map((m, i) => (i === 5 ? `${monthLabel(m)} (MTD)` : monthLabel(m)))}
            series={[{ name: 'Sales', color: BLUE, values: sales }, { name: 'Purchases', color: ORANGE, values: purchases }]} />
        </Card>

        <Card title="Needs attention">
          <ul className="todo">
            {todo.map((t) => (
              <li key={t.label}>
                <Link to={t.to}><span>{t.label}</span><span className={t.n ? 'count' : 'count zero'}>{t.n}</span></Link>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Receivables ageing" action={<Link to="/accounting" className="link small">Details →</Link>}>
          <RankBars color={BLUE} rows={ageing.map((b) => ({ label: b.label, value: b.amount }))} />
        </Card>

        <Card title="Top customers, last 6 months">
          <RankBars color={BLUE} rows={top} />
        </Card>

        <Card title="Low stock" action={<Link to="/inventory" className="link small">Inventory →</Link>}>
          {lowStock.length ? (
            <table className="compact">
              <thead><tr><th>Item</th><th className="num">On hand</th><th className="num">Reorder at</th></tr></thead>
              <tbody>
                {lowStock.slice(0, 6).map(({ it, q }) => (
                  <tr key={it.id}><td>{it.name}<div className="muted small">{money(avgCost(s, it.id))}/{it.uom}</div></td><td className="num text-bad">{qty(q)} {it.uom}</td><td className="num">{qty(it.reorderLevel)}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <p className="muted">All items are above their reorder level.</p>}
        </Card>

        <Card title="Recent invoices" className="span-2" action={<Link to="/sales" className="link small">All sales →</Link>}>
          <table className="compact">
            <thead><tr><th>Invoice</th><th>Customer</th><th>Date</th><th className="num">Total</th><th>Status</th></tr></thead>
            <tbody>
              {s.invoices.slice(0, 6).map((i) => {
                const st = i.paid >= i.total ? 'Paid' : i.dueDate < now ? 'Overdue' : i.paid ? 'Partly paid' : 'Unpaid';
                return (
                  <tr key={i.id}>
                    <td><Link to={`/sales/invoice/${i.id}/print`} className="link">{i.no}</Link></td>
                    <td>{party(s, i.customerId)?.name}</td>
                    <td>{fmtDate(i.date)}</td>
                    <td className="num">{money(i.total)}</td>
                    <td><Badge status={st} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>

        <Card title="Activity" action={<Link to="/audit" className="link small">Audit trail →</Link>}>
          <ul className="activity">
            {s.audit.slice(0, 7).map((a) => (
              <li key={a.id}><strong>{a.user.split(' ')[0]}</strong> {a.action.toLowerCase()} <span className="muted">· {a.ref}</span></li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
