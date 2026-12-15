import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth, useCan } from '@frontend/packages/authentication/index';
import { useLocalRealtime } from '@frontend/packages/realtime/index';
import type { Branch, KdsTicket, KitchenStation, OrderItemStatus } from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Select } from '@frontend/packages/ui/index';
import { ArrowUpCircle, Check, CheckCircle2, Flame, RefreshCw, RotateCcw, Volume2, VolumeX } from 'lucide-react';

type ViewBucket = 'active' | 'ready' | 'served';

function formatElapsed(createdAtIso: string, nowMs: number): { label: string; minutes: number } {
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(createdAtIso).getTime()) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return {
    label: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    minutes: mins,
  };
}

function getSlaStatus(minutes: number): { label: string; className: string } {
  if (minutes >= 18) {
    return { label: 'Delayed', className: 'text-red-700 dark:text-red-400 font-semibold' };
  }
  if (minutes >= 10) {
    return { label: 'Watch', className: 'text-amber-700 dark:text-amber-400 font-semibold' };
  }
  return { label: 'On Time', className: 'text-green-700 dark:text-green-400 font-medium' };
}

function playTicketChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.09);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
  } catch {
    // Ignore audio context autoplay restrictions cleanly
  }
}

export function KitchenDisplayPage() {
  const { restaurant, user } = useAuth();
  const canUpdate = useCan('kitchen.update');
  const queryClient = useQueryClient();

  const branches: Branch[] = restaurant?.branches ?? [];
  const defaultBranchId = user?.default_branch_id ?? branches[0]?.id ?? 1;

  const [selectedBranchId, setSelectedBranchId] = useState<number>(defaultBranchId);
  const [selectedStationId, setSelectedStationId] = useState<string>('all');
  const [viewBucket, setViewBucket] = useState<ViewBucket>('active');
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const knownTicketIdsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const { data: stations = [] } = useQuery({
    queryKey: ['kitchen-stations', selectedBranchId],
    queryFn: () => apiRequest<KitchenStation[]>('/api/v1/kitchen/stations'),
  });

  const branchStations = useMemo(
    () => stations.filter((s) => s.branch_id === selectedBranchId),
    [stations, selectedBranchId]
  );

  const {
    data: tickets = [],
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['kds-tickets', selectedBranchId, selectedStationId, viewBucket],
    queryFn: () => {
      const params = new URLSearchParams();
      params.set('branch_id', String(selectedBranchId));
      if (selectedStationId !== 'all') params.set('station_id', selectedStationId);
      if (viewBucket === 'served') params.set('include_served', '1');
      return apiRequest<KdsTicket[]>(`/api/v1/kds/tickets?${params.toString()}`);
    },
    refetchInterval: 20000,
  });

  useEffect(() => {
    const prevIds = knownTicketIdsRef.current;
    const incomingNew = prevIds.size > 0 && tickets.some((t) => !prevIds.has(t.id) && t.status === 'queued');
    if (incomingNew && soundEnabled) {
      playTicketChime();
    }
    knownTicketIdsRef.current = new Set(tickets.map((t) => t.id));
  }, [tickets, soundEnabled]);

  const realtimeChannels = useMemo(() => {
    const ch = [`branch.${selectedBranchId}.kitchen`, `branch.${selectedBranchId}.orders`];
    if (selectedStationId !== 'all') {
      ch.push(`branch.${selectedBranchId}.station.${selectedStationId}`);
    }
    return ch;
  }, [selectedBranchId, selectedStationId]);

  const { connectionState } = useLocalRealtime({
    channels: realtimeChannels,
    onEvent: (msg) => {
      if (msg.event === 'order.created' && soundEnabled) {
        playTicketChime();
      }
      void queryClient.invalidateQueries({ queryKey: ['kds-tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
    },
    onReconnect: () => {
      void queryClient.invalidateQueries({ queryKey: ['kds-tickets'] });
    },
  });

  const updateTicketStatus = useMutation({
    mutationFn: ({
      uuid,
      status,
      recall,
    }: {
      uuid: string;
      status: 'queued' | 'preparing' | 'ready' | 'served';
      recall?: boolean;
    }) =>
      apiRequest<KdsTicket>(`/api/v1/kds/tickets/${uuid}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, recall }),
      }),
    onSuccess: (updated, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['kds-tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['waiter-overview'] });
      setFeedback({
        type: 'success',
        message: vars.recall
          ? `Ticket ${updated.ticket_number} recalled to prep queue.`
          : `Ticket ${updated.ticket_number} marked ${updated.status}.`,
      });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to update ticket.' });
    },
  });

  const toggleItemStatus = useMutation({
    mutationFn: ({ ticketUuid, itemId, status }: { ticketUuid: string; itemId: number; status: OrderItemStatus }) =>
      apiRequest<KdsTicket>(`/api/v1/kds/tickets/${ticketUuid}/items/${itemId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['kds-tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['waiter-overview'] });
    },
    onError: (err) => {
      setFeedback({ type: 'error', message: err instanceof Error ? err.message : 'Unable to update item status.' });
    },
  });

  const togglePriority = useMutation({
    mutationFn: ({ uuid, priority }: { uuid: string; priority: number }) =>
      apiRequest<KdsTicket>(`/api/v1/kds/tickets/${uuid}/priority`, {
        method: 'PATCH',
        body: JSON.stringify({ priority }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['kds-tickets'] });
    },
  });

  const filteredTickets = useMemo(() => {
    if (viewBucket === 'active') {
      return tickets.filter((t) => t.status === 'queued' || t.status === 'preparing');
    }
    if (viewBucket === 'ready') {
      return tickets.filter((t) => t.status === 'ready');
    }
    return tickets.filter((t) => t.status === 'served');
  }, [tickets, viewBucket]);

  const counts = useMemo(
    () => ({
      queued: tickets.filter((t) => t.status === 'queued').length,
      preparing: tickets.filter((t) => t.status === 'preparing').length,
      ready: tickets.filter((t) => t.status === 'ready').length,
    }),
    [tickets]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Kitchen Display System</h1>
          <div className="text-sm text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-2 mt-0.5">
            <span>Station-routed preparation queue with live elapsed timers and recall</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
              <span
                className={`h-2 w-2 rounded-full ${
                  connectionState === 'connected'
                    ? 'bg-green-600'
                    : connectionState === 'reconnecting'
                      ? 'bg-amber-500'
                      : 'bg-slate-400'
                }`}
              />
              <span>
                {connectionState === 'connected'
                  ? 'Live Socket Connected'
                  : connectionState === 'reconnecting'
                    ? 'Reconnecting Socket'
                    : 'Socket Offline'}
              </span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {branches.length > 1 && (
            <Select
              aria-label="Filter KDS by branch"
              value={String(selectedBranchId)}
              onChange={(e) => {
                setSelectedBranchId(Number(e.target.value));
                setSelectedStationId('all');
              }}
              className="w-44"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </Select>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setSoundEnabled((s) => !s)}
          >
            {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            {soundEnabled ? 'Chime On' : 'Chime Muted'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs flex items-center justify-between gap-4 ${
            feedback.type === 'success'
              ? 'border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950/40 text-green-800 dark:text-green-300'
              : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Queued Tickets</span>
            <span className="text-2xl font-bold tabular-nums">{counts.queued}</span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">In Preparation</span>
            <span className="text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">{counts.preparing}</span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Ready at Expo Pass</span>
            <span className="text-2xl font-bold tabular-nums text-green-700 dark:text-green-400">{counts.ready}</span>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedStationId('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              selectedStationId === 'all'
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            All Stations
          </button>
          {branchStations.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setSelectedStationId(String(st.id))}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedStationId === String(st.id)
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {st.name}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit">
          {(
            [
              { id: 'active', label: 'Active Queue' },
              { id: 'ready', label: 'Ready at Pass' },
              { id: 'served', label: 'Served / Recall' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setViewBucket(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewBucket === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Card>
          <CardContent className="p-8 text-sm text-slate-500">Loading kitchen tickets...</CardContent>
        </Card>
      ) : filteredTickets.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center space-y-2">
            <Flame className="h-7 w-7 text-slate-400 mx-auto" />
            <p className="text-sm font-medium">No kitchen tickets in this queue.</p>
            <p className="text-xs text-slate-500">
              New dine-in, QR menu, takeaway, and POS orders route here automatically by station.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredTickets.map((ticket) => {
            const elapsed = formatElapsed(ticket.created_at, nowMs);
            const sla = getSlaStatus(elapsed.minutes);
            const isRush = ticket.priority > 0;

            return (
              <Card
                key={ticket.uuid}
                className={
                  isRush
                    ? 'border-red-400 dark:border-red-700'
                    : ticket.status === 'ready'
                      ? 'border-green-400 dark:border-green-800'
                      : ''
                }
              >
                <CardHeader className="pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="font-mono text-base tabular-nums">
                        {ticket.ticket_number} · {ticket.order_number}
                      </CardTitle>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {ticket.station_name} ·{' '}
                        {ticket.table ? `Table ${ticket.table.table_number}` : ticket.order_type.replace('_', '-')}
                        {ticket.customer_name ? ` · ${ticket.customer_name}` : ''}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className={`font-mono text-sm tabular-nums ${sla.className}`}>{elapsed.label}</p>
                      <p className={`text-[11px] ${sla.className}`}>
                        {isRush ? `Rush · ${sla.label}` : sla.label}
                      </p>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="p-4 space-y-4">
                  {ticket.order_notes && (
                    <div className="rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 px-3 py-2 text-xs text-amber-900 dark:text-amber-300">
                      Order Note: {ticket.order_notes}
                    </div>
                  )}

                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {ticket.items.map((item) => {
                      const isDone = item.status === 'ready' || item.status === 'served';
                      const isCancelled = item.status === 'cancelled';
                      return (
                        <div key={item.id} className="py-2.5 flex items-start justify-between gap-2">
                          <div className={isCancelled ? 'line-through text-slate-400' : ''}>
                            <p className="font-semibold text-sm">
                              <span className="font-mono tabular-nums mr-1.5">{item.quantity}x</span>
                              {item.product_name}
                              {item.variation_name ? ` (${item.variation_name})` : ''}
                            </p>
                            {item.modifiers.length > 0 && (
                              <p className="text-slate-500 mt-0.5">
                                {item.modifiers.map((m) => m.modifier_name).join(', ')}
                              </p>
                            )}
                            {item.notes && (
                              <p className="text-amber-700 dark:text-amber-400 mt-0.5 font-medium">
                                Note: {item.notes}
                              </p>
                            )}
                          </div>

                          {!isCancelled && canUpdate && ticket.status !== 'served' && (
                            <button
                              type="button"
                              onClick={() =>
                                toggleItemStatus.mutate({
                                  ticketUuid: ticket.uuid,
                                  itemId: item.id,
                                  status: isDone ? 'preparing' : 'ready',
                                })
                              }
                              className={`px-2.5 py-1 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                                isDone
                                  ? 'border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-950/40 text-green-800 dark:text-green-300'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {isDone ? 'Ready' : 'Mark Item Ready'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {canUpdate && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      {ticket.status !== 'served' ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            togglePriority.mutate({
                              uuid: ticket.uuid,
                              priority: isRush ? 0 : 1,
                            })
                          }
                        >
                          <ArrowUpCircle className="h-3.5 w-3.5" />
                          {isRush ? 'Clear Rush' : 'Rush'}
                        </Button>
                      ) : (
                        <span className="text-xs text-slate-500">Served</span>
                      )}

                      <div className="flex items-center gap-2">
                        {ticket.status === 'queued' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={updateTicketStatus.isPending}
                            onClick={() =>
                              updateTicketStatus.mutate({ uuid: ticket.uuid, status: 'preparing' })
                            }
                          >
                            Start Prep
                          </Button>
                        )}
                        {(ticket.status === 'queued' || ticket.status === 'preparing') && (
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={updateTicketStatus.isPending}
                            onClick={() =>
                              updateTicketStatus.mutate({ uuid: ticket.uuid, status: 'ready' })
                            }
                          >
                            <Check className="h-3.5 w-3.5" />
                            Bump Ready
                          </Button>
                        )}
                        {ticket.status === 'ready' && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={updateTicketStatus.isPending}
                              onClick={() =>
                                updateTicketStatus.mutate({ uuid: ticket.uuid, status: 'preparing', recall: true })
                              }
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Recall
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={updateTicketStatus.isPending}
                              onClick={() =>
                                updateTicketStatus.mutate({ uuid: ticket.uuid, status: 'served' })
                              }
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Mark Served
                            </Button>
                          </>
                        )}
                        {ticket.status === 'served' && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={updateTicketStatus.isPending}
                            onClick={() =>
                              updateTicketStatus.mutate({ uuid: ticket.uuid, status: 'preparing', recall: true })
                            }
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Recall to Kitchen
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
