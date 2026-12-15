import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth, useCan } from '@frontend/packages/authentication/index';
import type {
  PayrollRun,
  StaffAttendanceLog,
  StaffProfileOverview,
} from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from '@frontend/packages/ui/index';
import { formatCurrency, formatTimestamp } from '@frontend/packages/utilities/index';
import { CheckCircle2, Clock, Plus, UserCheck, Wallet } from 'lucide-react';

type HrTab = 'profiles' | 'attendance' | 'payroll';

export function HrAndPayrollPage() {
  const { restaurant, user } = useAuth();
  const canFinance = useCan('finance.manage');
  const canStaff = useCan('staff.manage');
  const queryClient = useQueryClient();
  const currency = restaurant?.currency_code ?? 'USD';
  const timezone = restaurant?.timezone ?? 'UTC';
  const branches = restaurant?.branches ?? [];
  const [selectedBranchId, setSelectedBranchId] = useState<number>(
    user?.default_branch_id ?? branches[0]?.id ?? 1
  );

  const [activeTab, setActiveTab] = useState<HrTab>(canStaff ? 'profiles' : 'payroll');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; message: string } | null>(null);

  const [profileForm, setProfileForm] = useState({
    user_id: '',
    job_title: '',
    employment_type: 'full_time' as 'full_time' | 'part_time' | 'contract',
    pay_basis: 'monthly' as 'monthly' | 'hourly',
    base_salary: '0',
    hourly_rate: '0',
    hired_on: new Date().toISOString().slice(0, 10),
  });

  const [clockUserId, setClockUserId] = useState('');
  const [clockNotes, setClockNotes] = useState('');

  const today = new Date();
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const monthEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const [payrollForm, setPayrollForm] = useState({
    period_label: `${today.toLocaleString('en-US', { month: 'short' })} ${today.getUTCFullYear()}`,
    period_start: monthStart,
    period_end: monthEnd,
  });

  const { data: profiles = [] } = useQuery({
    queryKey: ['hr-profiles'],
    queryFn: () => apiRequest<StaffProfileOverview[]>('/api/v1/hr/profiles'),
    enabled: canStaff,
  });

  const { data: attendance = [] } = useQuery({
    queryKey: ['hr-attendance', selectedBranchId],
    queryFn: () => apiRequest<StaffAttendanceLog[]>(`/api/v1/hr/attendance?branch_id=${selectedBranchId}`),
    enabled: canStaff,
  });

  const { data: payrollRuns = [] } = useQuery({
    queryKey: ['hr-payroll', selectedBranchId],
    queryFn: () => apiRequest<PayrollRun[]>(`/api/v1/hr/payroll?branch_id=${selectedBranchId}`),
    enabled: canFinance,
  });

  const invalidateHr = () => {
    void queryClient.invalidateQueries({ queryKey: ['hr-profiles'] });
    void queryClient.invalidateQueries({ queryKey: ['hr-attendance'] });
    void queryClient.invalidateQueries({ queryKey: ['hr-payroll'] });
    void queryClient.invalidateQueries({ queryKey: ['finance-expenses'] });
  };

  const saveProfileMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/hr/profiles', {
        method: 'POST',
        body: JSON.stringify({
          user_id: Number(profileForm.user_id),
          branch_id: selectedBranchId,
          job_title: profileForm.job_title,
          employment_type: profileForm.employment_type,
          pay_basis: profileForm.pay_basis,
          base_salary: Number(profileForm.base_salary || 0),
          hourly_rate: Number(profileForm.hourly_rate || 0),
          hired_on: profileForm.hired_on || null,
        }),
      }),
    onSuccess: () => {
      setFeedback({ type: 'ok', message: 'Staff HR & compensation profile updated.' });
      invalidateHr();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const clockInMutation = useMutation({
    mutationFn: () =>
      apiRequest<StaffAttendanceLog>('/api/v1/hr/attendance/clock-in', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          user_id: Number(clockUserId),
          notes: clockNotes || null,
        }),
      }),
    onSuccess: (log) => {
      setFeedback({ type: 'ok', message: `${log.user?.name ?? 'Staff'} clocked in.` });
      setClockNotes('');
      invalidateHr();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const clockOutMutation = useMutation({
    mutationFn: (uuid: string) =>
      apiRequest<StaffAttendanceLog>(`/api/v1/hr/attendance/${uuid}/clock-out`, { method: 'POST' }),
    onSuccess: (log) => {
      setFeedback({
        type: 'ok',
        message: `${log.user?.name ?? 'Staff'} clocked out (${log.minutes_worked} min worked).`,
      });
      invalidateHr();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const generatePayrollMutation = useMutation({
    mutationFn: () =>
      apiRequest<PayrollRun>('/api/v1/hr/payroll/generate', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: selectedBranchId,
          ...payrollForm,
        }),
      }),
    onSuccess: (run) => {
      setFeedback({
        type: 'ok',
        message: `Generated draft payroll ${run.period_label} totaling ${formatCurrency(run.total_net, currency)}.`,
      });
      invalidateHr();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const payPayrollMutation = useMutation({
    mutationFn: (uuid: string) =>
      apiRequest<PayrollRun>(`/api/v1/hr/payroll/${uuid}/pay`, { method: 'POST' }),
    onSuccess: (run) => {
      setFeedback({
        type: 'ok',
        message: `Payroll ${run.period_label} disbursed and recorded in Finance Expenses.`,
      });
      invalidateHr();
    },
    onError: (err: Error) => setFeedback({ type: 'err', message: err.message }),
  });

  const loadProfileForEdit = (row: StaffProfileOverview) => {
    setProfileForm({
      user_id: String(row.user_id),
      job_title: row.profile?.job_title ?? row.roles[0] ?? 'Staff',
      employment_type: row.profile?.employment_type ?? 'full_time',
      pay_basis: row.profile?.pay_basis ?? 'monthly',
      base_salary: String(row.profile?.base_salary ?? 0),
      hourly_rate: String(row.profile?.hourly_rate ?? 0),
      hired_on: row.profile?.hired_on?.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">HR, Attendance &amp; Payroll</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Staff salary profiles, shift clock-in/clock-out logs, and automated period payroll calculation.
          </p>
        </div>

        {branches.length > 1 && (
          <div className="w-full sm:w-56">
            <Label htmlFor="hr-branch">Active Branch</Label>
            <Select
              id="hr-branch"
              value={String(selectedBranchId)}
              onChange={(e) => setSelectedBranchId(Number(e.target.value))}
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </Select>
          </div>
        )}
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
        {canStaff && (
          <>
            <Button
              variant={activeTab === 'profiles' ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setActiveTab('profiles')}
            >
              <UserCheck className="h-4 w-4 shrink-0" />
              <span>Compensation Profiles</span>
            </Button>
            <Button
              variant={activeTab === 'attendance' ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setActiveTab('attendance')}
            >
              <Clock className="h-4 w-4 shrink-0" />
              <span>Shift Attendance</span>
            </Button>
          </>
        )}
        {canFinance && (
          <Button
            variant={activeTab === 'payroll' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setActiveTab('payroll')}
          >
            <Wallet className="h-4 w-4 shrink-0" />
            <span>Payroll Runs</span>
          </Button>
        )}
      </div>

      {activeTab === 'profiles' && canStaff && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4">
            <CardHeader>
              <CardTitle>Configure Staff Compensation</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  saveProfileMutation.mutate();
                }}
                className="space-y-4"
              >
                <div>
                  <Label htmlFor="hr-staff">Staff Member</Label>
                  <Select
                    id="hr-staff"
                    required
                    value={profileForm.user_id}
                    onChange={(e) => {
                      const row = profiles.find((p) => p.user_id === Number(e.target.value));
                      if (row) loadProfileForEdit(row);
                      else setProfileForm({ ...profileForm, user_id: e.target.value });
                    }}
                  >
                    <option value="">Select staff member...</option>
                    {profiles.map((p) => (
                      <option key={p.user_id} value={p.user_id}>
                        {p.name} ({p.roles.join(', ') || 'Staff'})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="hr-title">Job Title</Label>
                  <Input
                    id="hr-title"
                    required
                    value={profileForm.job_title}
                    onChange={(e) => setProfileForm({ ...profileForm, job_title: e.target.value })}
                    placeholder="Line Cook"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="hr-emp">Employment</Label>
                    <Select
                      id="hr-emp"
                      value={profileForm.employment_type}
                      onChange={(e) =>
                        setProfileForm({
                          ...profileForm,
                          employment_type: e.target.value as 'full_time' | 'part_time' | 'contract',
                        })
                      }
                    >
                      <option value="full_time">Full Time</option>
                      <option value="part_time">Part Time</option>
                      <option value="contract">Contract</option>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="hr-basis">Pay Basis</Label>
                    <Select
                      id="hr-basis"
                      value={profileForm.pay_basis}
                      onChange={(e) =>
                        setProfileForm({ ...profileForm, pay_basis: e.target.value as 'monthly' | 'hourly' })
                      }
                    >
                      <option value="monthly">Monthly Salary</option>
                      <option value="hourly">Hourly Rate</option>
                    </Select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="hr-salary">Base Salary ({currency})</Label>
                    <Input
                      id="hr-salary"
                      type="number"
                      step="0.01"
                      min="0"
                      value={profileForm.base_salary}
                      onChange={(e) => setProfileForm({ ...profileForm, base_salary: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="hr-hourly">Hourly Rate ({currency})</Label>
                    <Input
                      id="hr-hourly"
                      type="number"
                      step="0.01"
                      min="0"
                      value={profileForm.hourly_rate}
                      onChange={(e) => setProfileForm({ ...profileForm, hourly_rate: e.target.value })}
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="hr-hired">Hire Date</Label>
                  <Input
                    id="hr-hired"
                    type="date"
                    value={profileForm.hired_on}
                    onChange={(e) => setProfileForm({ ...profileForm, hired_on: e.target.value })}
                  />
                </div>
                <Button type="submit" className="w-full" disabled={saveProfileMutation.isPending}>
                  {saveProfileMutation.isPending ? 'Saving...' : 'Save HR Profile'}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-8">
            <CardHeader>
              <CardTitle>Staff Compensation Roster ({profiles.length})</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Staff Member</th>
                    <th className="py-3 px-4">Job Title</th>
                    <th className="py-3 px-4">Pay Basis</th>
                    <th className="py-3 px-4">Rate / Salary</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {profiles.map((row) => (
                    <tr key={row.user_id}>
                      <td className="py-3 px-4">
                        <p className="font-medium">{row.name}</p>
                        <p className="text-xs text-slate-500">{row.roles.join(', ')}</p>
                      </td>
                      <td className="py-3 px-4">{row.profile?.job_title ?? 'Unassigned'}</td>
                      <td className="py-3 px-4 capitalize">
                        {row.profile ? `${row.profile.pay_basis} (${row.profile.employment_type.replace('_', ' ')})` : 'Not set'}
                      </td>
                      <td className="py-3 px-4 font-semibold tabular-nums">
                        {row.profile
                          ? row.profile.pay_basis === 'hourly'
                            ? `${formatCurrency(row.profile.hourly_rate, currency)}/hr`
                            : `${formatCurrency(row.profile.base_salary, currency)}/mo`
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Button variant="outline" size="sm" onClick={() => loadProfileForEdit(row)}>
                          Configure
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'attendance' && canStaff && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4">
            <CardHeader>
              <CardTitle>Clock In Staff Shift</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  clockInMutation.mutate();
                }}
                className="space-y-4"
              >
                <div>
                  <Label htmlFor="att-user">Staff Member</Label>
                  <Select
                    id="att-user"
                    required
                    value={clockUserId}
                    onChange={(e) => setClockUserId(e.target.value)}
                  >
                    <option value="">Select staff member...</option>
                    {profiles.map((p) => (
                      <option key={p.user_id} value={p.user_id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="att-notes">Shift Notes</Label>
                  <Input
                    id="att-notes"
                    value={clockNotes}
                    onChange={(e) => setClockNotes(e.target.value)}
                    placeholder="Evening dinner service"
                  />
                </div>
                <Button type="submit" className="w-full" disabled={clockInMutation.isPending}>
                  <Plus className="h-4 w-4 shrink-0" />
                  <span>Clock In Now</span>
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-8">
            <CardHeader>
              <CardTitle>Attendance Log ({attendance.length})</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Staff Member</th>
                    <th className="py-3 px-4">Clock In</th>
                    <th className="py-3 px-4">Clock Out</th>
                    <th className="py-3 px-4">Duration</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {attendance.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        No attendance entries recorded yet.
                      </td>
                    </tr>
                  ) : (
                    attendance.map((log) => (
                      <tr key={log.uuid}>
                        <td className="py-3 px-4 font-medium">{log.user?.name ?? `User #${log.user_id}`}</td>
                        <td className="py-3 px-4 text-xs tabular-nums">{formatTimestamp(log.clock_in_at, timezone)}</td>
                        <td className="py-3 px-4 text-xs tabular-nums">
                          {log.clock_out_at ? formatTimestamp(log.clock_out_at, timezone) : 'On Shift'}
                        </td>
                        <td className="py-3 px-4 tabular-nums">
                          {log.clock_out_at ? `${log.minutes_worked} min` : 'Active'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {!log.clock_out_at && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => clockOutMutation.mutate(log.uuid)}
                            >
                              Clock Out
                            </Button>
                          )}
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

      {activeTab === 'payroll' && canFinance && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4">
            <CardHeader>
              <CardTitle>Generate Payroll Run</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  generatePayrollMutation.mutate();
                }}
                className="space-y-4"
              >
                <div>
                  <Label htmlFor="pay-label">Pay Period Label</Label>
                  <Input
                    id="pay-label"
                    required
                    value={payrollForm.period_label}
                    onChange={(e) => setPayrollForm({ ...payrollForm, period_label: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="pay-start">Start Date</Label>
                    <Input
                      id="pay-start"
                      type="date"
                      required
                      value={payrollForm.period_start}
                      onChange={(e) => setPayrollForm({ ...payrollForm, period_start: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="pay-end">End Date</Label>
                    <Input
                      id="pay-end"
                      type="date"
                      required
                      value={payrollForm.period_end}
                      onChange={(e) => setPayrollForm({ ...payrollForm, period_end: e.target.value })}
                    />
                  </div>
                </div>
                <Button type="submit" className="w-full" disabled={generatePayrollMutation.isPending}>
                  {generatePayrollMutation.isPending ? 'Calculating...' : 'Generate Payroll Sheet'}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-8">
            <CardHeader>
              <CardTitle>Payroll History ({payrollRuns.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {payrollRuns.length === 0 ? (
                <p className="text-sm text-slate-500">No payroll runs created yet.</p>
              ) : (
                payrollRuns.map((run) => (
                  <div key={run.uuid} className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-sm">{run.period_label}</p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {run.period_start} to {run.period_end}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-base font-bold tabular-nums">
                          {formatCurrency(run.total_net, currency)}
                        </span>
                        {run.status === 'paid' ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Paid
                          </span>
                        ) : (
                          <Button size="sm" onClick={() => payPayrollMutation.mutate(run.uuid)}>
                            Pay &amp; Post Expense
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                      {run.items.map((item) => (
                        <div key={item.id} className="flex justify-between tabular-nums">
                          <span>
                            {item.staff_name} ({item.hours_worked}h logged)
                          </span>
                          <span className="font-medium">{formatCurrency(item.net_pay, currency)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
