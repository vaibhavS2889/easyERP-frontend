/** An order from a backend that doesn't send the newer fields still works in the frontend. */
import { describe, expect, it } from 'vitest';
import { ApiClient, type Transport } from '../client';
import { endpoints } from '../endpoints';

const bare = {
  id: 'o1', number: 'SO-0001', kind: 'SALE', status: 'QUOTE', total: '88.50', subtotal: '75.00', tax: '13.50', taxSplit: 'INTRA',
  lines: [{ id: 'l1', product: { id: 'p1', sku: 'HELMET-Y', name: 'Safety Helmet, Yellow', unit: 'pcs' }, quantity: '10', unitPrice: '7.50', taxRate: '18', done: '0', amount: '75.00', tax: '13.50' }],
};

describe('orders from an older backend', () => {
  it('fill in sources, changePending and the other optional fields', async () => {
    const t: Transport = async (req) => (req.path.endsWith('/sales/orders')
      ? { status: 200, body: { items: [bare], total: 1, page: 1, pageSize: 20 } }
      : { status: 200, body: bare });
    const api = endpoints(new ApiClient(t, 'old'));
    const o = await api.order('SALE', 'o1');
    expect(o.lines[0].sources).toEqual([]);
    expect([o.changePending, o.payments, o.history, o.document]).toEqual([false, [], [], null]);
    expect((await api.orders('SALE')).items[0].lines[0].sources).toEqual([]);
  });
});
