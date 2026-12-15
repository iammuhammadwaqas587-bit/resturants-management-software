import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import type {
  Coupon,
  Customer,
  LoyaltyTransaction,
} from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from '@frontend/packages/ui/index';
import { formatCurrency, formatTimestamp } from '@frontend/packages/utilities/index';
import { Award, Plus, Search, Tag, Users } from 'lucide-react';

type CrmTab = 'customers' | 'coupons';

export function CrmAndLoyaltyPage() {
  const { restaurant } = useAuth();
  const queryClient = useQueryClient();
  const currency = restaurant?.currency_code ?? 'USD';
  const timezone = restaurant?.timezone ?? 'UTC';

  const [activeTab, setActiveTab] = useState<CrmTab>('customers');
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; message: string } | null>(null);

  const [customerForm, setCustomerForm] = useState({
    name: '',
    phone: '',
    email: '',
    initial_points: '0',
    notes: '',
  });

  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [loyaltyDelta, setLoyaltyDelta] = useState('50');
  const [loyaltyNotes, setLoyaltyNotes] = useState('');

  const [couponForm, setCouponForm] = useState({
    code: '',
    description: '',
    discount_type: 'percentage' as 'percentage' | 'fixed',
    discount_value: '10',
    min_order_amount: '0',
    max_discount_amount: '',
    usage_limit: '',
    expires_at: '',
  });

  const { data: customers = [], isLoading: loadingCustomers } = useQuery({
    queryKey: ['crm-customers', search],
    queryFn: () =>
      apiRequest<Customer[]>(
        `/api/v1/crm/customers${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''}`
      ),
  });

  const { data: loyaltyLedger = [] } = useQuery({
    queryKey: ['crm-loyalty-tx', selectedCustomer?.uuid],
    queryFn: () =>
      apiRequest<LoyaltyTransaction[]>(`/api/v1/crm/customers/${selectedCustomer!.uuid}/transactions`),
    enabled: Boolean(selectedCustomer),
  });

  const { data: coupons = [] } = useQuery({
    queryKey: ['crm-coupons'],
    queryFn: () => apiRequest<Coupon[]>('/api/v1/crm/coupons'),
  });

  const invalidateCrm = () => {
    void queryClient.invalidateQueries({ queryKey: ['crm-customers'] });
    void queryClient.invalidateQueries({ queryKey: ['crm-loyalty-tx'] });
    void queryClient.invalidateQueries({ queryKey: ['crm-coupons'] });
  };

  const createCustomerMutation = useMutation({
    mutationFn: () =>
      apiRequest<Customer>('/api/v1/crm/customers', {
        method: 'POST',
        body: JSON.stringify({
          name: customerForm.name,
          phone: customerForm.phone,
          email: customerForm.email || null,
          initial_points: Number(customerForm.initial_points || 0),
          notes: customerForm.notes || null,
        }),
      }),
    onSuccess: (created) => {
      setFeedback({ type: 'ok', message: `Customer ${created.name} registered.` });
      setCustomerForm({ name: '', phone: '', email: '', initial_points: '0', notes: '' });
      setSelectedCustomer(created);
      invalidateCrm();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const adjustLoyaltyMutation = useMutation({
    mutationFn: () => {
      if (!selectedCustomer) throw new Error('Select a customer first');
      return apiRequest<{ customer: Customer; transaction: LoyaltyTransaction }>(
        `/api/v1/crm/customers/${selectedCustomer.uuid}/loyalty`,
        {
          method: 'POST',
          body: JSON.stringify({
            points_delta: Number(loyaltyDelta),
            notes: loyaltyNotes,
          }),
        }
      );
    },
    onSuccess: (res) => {
      setFeedback({
        type: 'ok',
        message: `Updated ${res.customer.name} loyalty balance to ${res.customer.loyalty_points} pts.`,
      });
      setSelectedCustomer(res.customer);
      setLoyaltyNotes('');
      invalidateCrm();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const createCouponMutation = useMutation({
    mutationFn: () =>
      apiRequest<Coupon>('/api/v1/crm/coupons', {
        method: 'POST',
        body: JSON.stringify({
          code: couponForm.code,
          description: couponForm.description,
          discount_type: couponForm.discount_type,
          discount_value: Number(couponForm.discount_value),
          min_order_amount: Number(couponForm.min_order_amount || 0),
          max_discount_amount: couponForm.max_discount_amount ? Number(couponForm.max_discount_amount) : null,
          usage_limit: couponForm.usage_limit ? Number(couponForm.usage_limit) : null,
          expires_at: couponForm.expires_at || null,
        }),
      }),
    onSuccess: (created) => {
      setFeedback({ type: 'ok', message: `Promo coupon ${created.code} created.` });
      setCouponForm({
        code: '',
        description: '',
        discount_type: 'percentage',
        discount_value: '10',
        min_order_amount: '0',
        max_discount_amount: '',
        usage_limit: '',
        expires_at: '',
      });
      invalidateCrm();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const toggleCouponMutation = useMutation({
    mutationFn: (uuid: string) =>
      apiRequest<Coupon>(`/api/v1/crm/coupons/${uuid}/toggle`, { method: 'PATCH' }),
    onSuccess: () => invalidateCrm(),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">CRM, Loyalty &amp; Promo Coupons</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Guest directory, loyalty point balances, and discount coupon campaigns redeemable directly at POS checkout.
        </p>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm flex items-center justify-between gap-4 ${
            feedback.type === 'ok'
              ? 'border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200'
              : 'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-xs font-medium underline shrink-0 cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        <Button
          variant={activeTab === 'customers' ? 'primary' : 'outline'}
          size="sm"
          onClick={() => setActiveTab('customers')}
        >
          <Users className="h-4 w-4 shrink-0" />
          <span>Customers &amp; Loyalty</span>
        </Button>
        <Button
          variant={activeTab === 'coupons' ? 'primary' : 'outline'}
          size="sm"
          onClick={() => setActiveTab('coupons')}
        >
          <Tag className="h-4 w-4 shrink-0" />
          <span>Promo Coupons ({coupons.length})</span>
        </Button>
      </div>

      {activeTab === 'customers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Register Guest Member</CardTitle>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    createCustomerMutation.mutate();
                  }}
                  className="space-y-3"
                >
                  <div>
                    <Label htmlFor="cust-name">Full Name</Label>
                    <Input
                      id="cust-name"
                      required
                      value={customerForm.name}
                      onChange={(e) => setCustomerForm({ ...customerForm, name: e.target.value })}
                      placeholder="Jordan Rivera"
                    />
                  </div>
                  <div>
                    <Label htmlFor="cust-phone">Phone Number</Label>
                    <Input
                      id="cust-phone"
                      required
                      value={customerForm.phone}
                      onChange={(e) => setCustomerForm({ ...customerForm, phone: e.target.value })}
                      placeholder="+15551234567"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="cust-email">Email</Label>
                      <Input
                        id="cust-email"
                        type="email"
                        value={customerForm.email}
                        onChange={(e) => setCustomerForm({ ...customerForm, email: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label htmlFor="cust-pts">Welcome Points</Label>
                      <Input
                        id="cust-pts"
                        type="number"
                        min="0"
                        value={customerForm.initial_points}
                        onChange={(e) => setCustomerForm({ ...customerForm, initial_points: e.target.value })}
                      />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="cust-notes">Preferences / Allergies</Label>
                    <Input
                      id="cust-notes"
                      value={customerForm.notes}
                      onChange={(e) => setCustomerForm({ ...customerForm, notes: e.target.value })}
                      placeholder="Prefers patio table"
                    />
                  </div>
                  <Button type="submit" className="w-full" disabled={createCustomerMutation.isPending}>
                    <Plus className="h-4 w-4 shrink-0" />
                    <span>Save Customer</span>
                  </Button>
                </form>
              </CardContent>
            </Card>

            {selectedCustomer && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Award className="h-4 w-4 text-teal-600" />
                    <span>Loyalty Ledger · {selectedCustomer.name}</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <p className="text-sm font-semibold tabular-nums">
                    Current Balance: {selectedCustomer.loyalty_points} pts
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      adjustLoyaltyMutation.mutate();
                    }}
                    className="space-y-2.5"
                  >
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label htmlFor="pts-delta">Points (+/-)</Label>
                        <Input
                          id="pts-delta"
                          type="number"
                          required
                          value={loyaltyDelta}
                          onChange={(e) => setLoyaltyDelta(e.target.value)}
                        />
                      </div>
                      <div>
                        <Label htmlFor="pts-notes">Reason</Label>
                        <Input
                          id="pts-notes"
                          required
                          value={loyaltyNotes}
                          onChange={(e) => setLoyaltyNotes(e.target.value)}
                          placeholder="Birthday reward"
                        />
                      </div>
                    </div>
                    <Button type="submit" variant="secondary" size="sm" className="w-full">
                      Post Points Adjustment
                    </Button>
                  </form>

                  <div className="space-y-1.5 text-xs max-h-56 overflow-y-auto pt-2 border-t border-slate-200 dark:border-slate-800">
                    {loyaltyLedger.length === 0 ? (
                      <p className="text-slate-500">No loyalty transactions yet.</p>
                    ) : (
                      loyaltyLedger.map((tx) => (
                        <div key={tx.uuid} className="flex justify-between gap-2 tabular-nums">
                          <span>{tx.notes || tx.type}</span>
                          <span className={tx.points_delta >= 0 ? 'text-teal-700 dark:text-teal-400 font-semibold' : 'text-red-600 font-semibold'}>
                            {tx.points_delta >= 0 ? `+${tx.points_delta}` : tx.points_delta} (bal {tx.balance_after})
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>

          <Card className="lg:col-span-8">
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <CardTitle>Customer Directory ({customers.length})</CardTitle>
              <div className="relative w-full sm:w-64">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name or phone..."
                  className="pl-9"
                />
              </div>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Guest</th>
                    <th className="py-3 px-4">Phone</th>
                    <th className="py-3 px-4">Loyalty Points</th>
                    <th className="py-3 px-4">Lifetime Spend</th>
                    <th className="py-3 px-4">Visits</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {loadingCustomers ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        Loading customers...
                      </td>
                    </tr>
                  ) : customers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No customers registered yet.
                      </td>
                    </tr>
                  ) : (
                    customers.map((c) => (
                      <tr key={c.uuid} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <p className="font-medium">{c.name}</p>
                          <p className="text-xs text-slate-500">{c.email || '—'}</p>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs">{c.phone}</td>
                        <td className="py-3 px-4 font-semibold tabular-nums">{c.loyalty_points} pts</td>
                        <td className="py-3 px-4 tabular-nums">{formatCurrency(c.lifetime_spend, currency)}</td>
                        <td className="py-3 px-4 tabular-nums">{c.visit_count}</td>
                        <td className="py-3 px-4 text-right">
                          <Button variant="outline" size="sm" onClick={() => setSelectedCustomer(c)}>
                            Points Ledger
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'coupons' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4">
            <CardHeader>
              <CardTitle>Create Promo Coupon</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  createCouponMutation.mutate();
                }}
                className="space-y-4"
              >
                <div>
                  <Label htmlFor="cpn-code">Coupon Code</Label>
                  <Input
                    id="cpn-code"
                    required
                    value={couponForm.code}
                    onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })}
                    placeholder="WELCOME15"
                  />
                </div>
                <div>
                  <Label htmlFor="cpn-desc">Campaign Description</Label>
                  <Input
                    id="cpn-desc"
                    required
                    value={couponForm.description}
                    onChange={(e) => setCouponForm({ ...couponForm, description: e.target.value })}
                    placeholder="15% off weekend dining"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="cpn-type">Discount Type</Label>
                    <Select
                      id="cpn-type"
                      value={couponForm.discount_type}
                      onChange={(e) =>
                        setCouponForm({ ...couponForm, discount_type: e.target.value as 'percentage' | 'fixed' })
                      }
                    >
                      <option value="percentage">Percentage (%)</option>
                      <option value="fixed">Fixed ({currency})</option>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="cpn-val">Discount Value</Label>
                    <Input
                      id="cpn-val"
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={couponForm.discount_value}
                      onChange={(e) => setCouponForm({ ...couponForm, discount_value: e.target.value })}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="cpn-min">Min Subtotal ({currency})</Label>
                    <Input
                      id="cpn-min"
                      type="number"
                      step="0.01"
                      min="0"
                      value={couponForm.min_order_amount}
                      onChange={(e) => setCouponForm({ ...couponForm, min_order_amount: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="cpn-limit">Usage Cap</Label>
                    <Input
                      id="cpn-limit"
                      type="number"
                      min="1"
                      placeholder="Unlimited"
                      value={couponForm.usage_limit}
                      onChange={(e) => setCouponForm({ ...couponForm, usage_limit: e.target.value })}
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="cpn-exp">Expiration Date</Label>
                  <Input
                    id="cpn-exp"
                    type="date"
                    value={couponForm.expires_at}
                    onChange={(e) => setCouponForm({ ...couponForm, expires_at: e.target.value })}
                  />
                </div>
                <Button type="submit" className="w-full" disabled={createCouponMutation.isPending}>
                  Create Promo Coupon
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-8">
            <CardHeader>
              <CardTitle>Active &amp; Scheduled Coupons ({coupons.length})</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Code &amp; Campaign</th>
                    <th className="py-3 px-4">Discount</th>
                    <th className="py-3 px-4">Usage</th>
                    <th className="py-3 px-4">Expires</th>
                    <th className="py-3 px-4">State</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {coupons.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No promo coupons created yet.
                      </td>
                    </tr>
                  ) : (
                    coupons.map((cpn) => (
                      <tr key={cpn.uuid}>
                        <td className="py-3 px-4">
                          <p className="font-mono font-semibold">{cpn.code}</p>
                          <p className="text-xs text-slate-500">{cpn.description}</p>
                        </td>
                        <td className="py-3 px-4 tabular-nums">
                          {cpn.discount_type === 'percentage'
                            ? `${cpn.discount_value}%`
                            : formatCurrency(cpn.discount_value, currency)}
                        </td>
                        <td className="py-3 px-4 tabular-nums">
                          {cpn.times_used} / {cpn.usage_limit ?? '∞'}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                          {cpn.expires_at ? formatTimestamp(cpn.expires_at, timezone) : 'No expiry'}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium">
                          <span className={cpn.is_active ? 'text-teal-700 dark:text-teal-400' : 'text-slate-500'}>
                            {cpn.is_active ? 'Active' : 'Paused'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => toggleCouponMutation.mutate(cpn.uuid)}
                          >
                            {cpn.is_active ? 'Pause' : 'Enable'}
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
