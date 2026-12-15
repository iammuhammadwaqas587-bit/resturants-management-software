import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import type { Branch } from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from '@frontend/packages/ui/index';
import { Plus } from 'lucide-react';

export function BranchesPage() {
  const { refreshSession } = useAuth();
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', code: '', address: '', phone: '' });

  const { data: branches = [], isLoading } = useQuery({
    queryKey: ['branches-list'],
    queryFn: () => apiRequest<Branch[]>('/api/v1/branches'),
  });

  const createBranch = useMutation({
    mutationFn: () =>
      apiRequest<Branch>('/api/v1/branches', {
        method: 'POST',
        body: JSON.stringify(form),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['branches-list'] });
      void queryClient.invalidateQueries({ queryKey: ['system-health'] });
      void refreshSession();
      setForm({ name: '', code: '', address: '', phone: '' });
      setShowForm(false);
      setError(null);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to create branch.');
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Branches</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Configure physical restaurant locations attached to this installation.
          </p>
        </div>
        <Button variant="primary" onClick={() => setShowForm((v) => !v)}>
          <Plus className="h-4 w-4" />
          Add Branch
        </Button>
      </div>

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>New Branch Location</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createBranch.mutate();
              }}
              className="space-y-4"
            >
              {error && (
                <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="br-name">Branch Name *</Label>
                  <Input
                    id="br-name"
                    required
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="br-code">Unique Code *</Label>
                  <Input
                    id="br-code"
                    required
                    placeholder="DOWNTOWN"
                    value={form.code}
                    onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                  />
                </div>
                <div>
                  <Label htmlFor="br-addr">Address</Label>
                  <Input
                    id="br-addr"
                    value={form.address}
                    onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                  />
                </div>
                <div>
                  <Label htmlFor="br-phone">Phone</Label>
                  <Input
                    id="br-phone"
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setShowForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="secondary" disabled={createBranch.isPending}>
                  {createBranch.isPending ? 'Saving...' : 'Save Branch'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          {isLoading ? (
            <div className="p-6 text-sm text-slate-500">Loading branches...</div>
          ) : (
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Branch</th>
                  <th className="py-2.5 px-4 font-medium">Code</th>
                  <th className="py-2.5 px-4 font-medium">Address</th>
                  <th className="py-2.5 px-4 font-medium">Role</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {branches.map((b) => (
                  <tr key={b.id}>
                    <td className="py-3 px-4 font-medium">{b.name}</td>
                    <td className="py-3 px-4 font-mono text-xs">{b.code}</td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{b.address || '—'}</td>
                    <td className="py-3 px-4 text-xs text-slate-500">{b.is_primary ? 'Primary Host' : 'Secondary'}</td>
                    <td className="py-3 px-4 text-xs font-medium text-green-700 dark:text-green-400">
                      {b.is_active ? 'Active' : 'Inactive'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
