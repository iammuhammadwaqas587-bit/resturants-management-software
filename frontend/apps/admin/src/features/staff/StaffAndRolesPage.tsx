import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import type { Role, StaffUser } from '@frontend/packages/types/index';
import { formatTimestamp } from '@frontend/packages/utilities/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from '@frontend/packages/ui/index';
import { Plus, Search } from 'lucide-react';

export function StaffAndRolesPage() {
  const { restaurant } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'staff' | 'roles'>('staff');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [formState, setFormState] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    pin: '',
    role_slug: 'cashier',
    default_branch_id: restaurant?.branches[0]?.id ?? 1,
  });

  const { data: staff = [], isLoading: loadingStaff } = useQuery({
    queryKey: ['staff-list'],
    queryFn: () => apiRequest<StaffUser[]>('/api/v1/staff'),
  });

  const { data: roles = [] } = useQuery({
    queryKey: ['roles-list'],
    queryFn: () => apiRequest<Role[]>('/api/v1/roles'),
  });

  const createMutation = useMutation({
    mutationFn: (payload: typeof formState) =>
      apiRequest<StaffUser>('/api/v1/staff', {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          pin: payload.pin.trim() || undefined,
          phone: payload.phone.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['staff-list'] });
      void queryClient.invalidateQueries({ queryKey: ['system-health'] });
      setShowForm(false);
      setFormError(null);
      setFormState({
        name: '',
        email: '',
        phone: '',
        password: '',
        pin: '',
        role_slug: 'cashier',
        default_branch_id: restaurant?.branches[0]?.id ?? 1,
      });
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Could not create staff member.');
    },
  });

  const toggleStatusMutation = useMutation({
    mutationFn: ({ id, is_active }: { id: number; is_active: boolean }) =>
      apiRequest<StaffUser>(`/api/v1/staff/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['staff-list'] });
    },
  });

  const filteredStaff = staff.filter((member) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      member.name.toLowerCase().includes(q) ||
      member.email.toLowerCase().includes(q) ||
      member.roles.some((r) => r.name.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Staff & Permissions</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Manage restaurant operators, POS PINs, and role-based access control.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('staff')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tab === 'staff' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Staff Directory
            </button>
            <button
              type="button"
              onClick={() => setTab('roles')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tab === 'roles' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Roles Matrix
            </button>
          </div>

          {tab === 'staff' && (
            <Button variant="primary" size="md" onClick={() => setShowForm((v) => !v)}>
              <Plus className="h-4 w-4" />
              Add Staff
            </Button>
          )}
        </div>
      </div>

      {tab === 'staff' && showForm && (
        <Card>
          <CardHeader>
            <CardTitle>Create Staff Account</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate(formState);
              }}
              className="space-y-4"
            >
              {formError && (
                <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {formError}
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <Label htmlFor="s-name">Full Name *</Label>
                  <Input
                    id="s-name"
                    required
                    value={formState.name}
                    onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="s-email">Email *</Label>
                  <Input
                    id="s-email"
                    type="email"
                    required
                    value={formState.email}
                    onChange={(e) => setFormState((s) => ({ ...s, email: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="s-role">Role *</Label>
                  <Select
                    id="s-role"
                    value={formState.role_slug}
                    onChange={(e) => setFormState((s) => ({ ...s, role_slug: e.target.value }))}
                  >
                    {roles
                      .filter((r) => r.slug !== 'owner')
                      .map((r) => (
                        <option key={r.slug} value={r.slug}>
                          {r.name}
                        </option>
                      ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="s-pass">Password (min 8 chars) *</Label>
                  <Input
                    id="s-pass"
                    type="password"
                    required
                    minLength={8}
                    value={formState.password}
                    onChange={(e) => setFormState((s) => ({ ...s, password: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="s-pin">POS PIN (4–8 digits)</Label>
                  <Input
                    id="s-pin"
                    type="password"
                    inputMode="numeric"
                    maxLength={8}
                    className="tabular-nums"
                    value={formState.pin}
                    onChange={(e) => setFormState((s) => ({ ...s, pin: e.target.value.replace(/\D/g, '') }))}
                  />
                </div>
                <div>
                  <Label htmlFor="s-branch">Assigned Branch</Label>
                  <Select
                    id="s-branch"
                    value={formState.default_branch_id}
                    onChange={(e) => setFormState((s) => ({ ...s, default_branch_id: Number(e.target.value) }))}
                  >
                    {(restaurant?.branches ?? []).map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button variant="outline" onClick={() => setShowForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="secondary" disabled={createMutation.isPending}>
                  {createMutation.isPending ? 'Saving...' : 'Create Staff Member'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {tab === 'staff' ? (
        <Card>
          <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <CardTitle>Staff Members ({filteredStaff.length})</CardTitle>
            <div className="relative w-full sm:w-64">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
              <Input
                placeholder="Search name, email, role..."
                className="pl-9"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {loadingStaff ? (
              <div className="p-6 text-sm text-slate-500">Loading staff directory...</div>
            ) : filteredStaff.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">No staff accounts match your filter.</div>
            ) : (
              <table className="w-full text-sm text-left border-t border-slate-200 dark:border-slate-800">
                <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Name</th>
                    <th className="py-2.5 px-4 font-medium">Role</th>
                    <th className="py-2.5 px-4 font-medium">PIN</th>
                    <th className="py-2.5 px-4 font-medium">Last Login</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredStaff.map((member) => (
                    <tr key={member.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{member.name}</div>
                        <div className="text-xs text-slate-500">{member.email}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                        {member.roles.map((r) => r.name).join(', ')}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-500">
                        {member.has_pin ? 'Configured' : 'Unset'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                        {member.last_login_at
                          ? formatTimestamp(member.last_login_at, restaurant?.timezone)
                          : 'Never'}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        <span className={member.is_active ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}>
                          {member.is_active ? 'Active' : 'Suspended'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {!member.is_owner ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={toggleStatusMutation.isPending}
                            onClick={() =>
                              toggleStatusMutation.mutate({
                                id: member.id,
                                is_active: !member.is_active,
                              })
                            }
                          >
                            {member.is_active ? 'Deactivate' : 'Activate'}
                          </Button>
                        ) : (
                          <span className="text-xs text-slate-400">Primary Owner</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {roles.map((role) => (
            <Card key={role.slug}>
              <CardHeader className="pb-2">
                <CardTitle>{role.name}</CardTitle>
                <p className="text-xs text-slate-500">{role.description}</p>
              </CardHeader>
              <CardContent>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed font-mono">
                  {role.permissions.map((p) => p.key).join(' · ')}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
