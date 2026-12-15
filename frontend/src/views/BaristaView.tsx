import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChefHat,
  CheckCircle2,
  Clock,
  Coffee,
  Filter,
  Flame,
  History,
  Loader2,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Timer,
} from 'lucide-react';
import { BaristaOrderCard } from '../components/BaristaOrderCard';
import { ExecutionHistoryModal } from '../components/ExecutionHistoryModal';
import { useStore } from '../context/StoreContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { realtimeClient } from '../services/websocket';
import type { Order, OrderEvent, OrderStatus } from '../types';
import { CHANNELS, DRINK_OPTIONS, SIZE_OPTIONS } from '../utils/constants';
import {
  capitalizeWord,
  formatDurationMs,
  getOrderDurationMs,
  shortId,
} from '../utils/format';
import { getOrCreateBaristaId } from '../utils/storage';

type BaristaTab = 'active' | 'history';

function mergeOrderEvent(existing: Order, event: OrderEvent): Order {
  const nextTimestamps = { ...(existing.timestamps ?? {}) };
  let nextStatus = existing.status;
  let nextBaristaId = existing.baristaId;
  let nextReason = existing.cancellationReason;
  let nextCancelledBy = existing.cancelledBy;

  switch (event.type) {
    case 'ORDER_QUEUED':
      nextStatus = 'QUEUED';
      nextTimestamps.queued = event.timestamp;
      break;
    case 'ORDER_ACCEPTED':
      nextStatus = 'ACCEPTED';
      nextTimestamps.accepted = event.timestamp;
      if (event.data?.baristaId) {
        nextBaristaId = event.data.baristaId;
      }
      break;
    case 'ORDER_COMPLETED':
      nextStatus = 'COMPLETED';
      nextTimestamps.completed = event.timestamp;
      if (event.data?.baristaId) {
        nextBaristaId = event.data.baristaId;
      }
      break;
    case 'ORDER_CANCELLED':
      nextStatus = 'CANCELLED';
      nextTimestamps.cancelled = event.timestamp;
      if (event.data?.reason) {
        nextReason = event.data.reason;
      }
      if (event.data?.cancelledBy) {
        nextCancelledBy = event.data.cancelledBy;
      }
      break;
    default:
      break;
  }

  return {
    ...existing,
    status: nextStatus,
    baristaId: nextBaristaId,
    cancellationReason: nextReason,
    cancelledBy: nextCancelledBy,
    timestamps: nextTimestamps,
    updatedAt: event.timestamp,
  };
}

function isSameUtcDay(iso?: string): boolean {
  if (!iso) return false;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  const now = new Date();
  return (
    date.getUTCFullYear() === now.getUTCFullYear() &&
    date.getUTCMonth() === now.getUTCMonth() &&
    date.getUTCDate() === now.getUTCDate()
  );
}

export function BaristaView() {
  const [baristaId] = useState(() => getOrCreateBaristaId());
  const { eventId, config, setStoreOpenLocal } = useStore();
  const { showToast } = useToast();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [togglingStore, setTogglingStore] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<BaristaTab>('active');
  const [historyModalOrderId, setHistoryModalOrderId] = useState<string | null>(
    null,
  );

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [drinkFilter, setDrinkFilter] = useState<string>('all');
  const [sizeFilter, setSizeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const activeSubsRef = useRef<Map<string, () => void>>(new Map());

  const upsertOrder = useCallback((incoming: Order) => {
    setOrders((prev) => {
      const idx = prev.findIndex((o) => o.orderId === incoming.orderId);
      if (idx === -1) {
        return [incoming, ...prev];
      }
      const next = [...prev];
      next[idx] = incoming;
      return next;
    });
  }, []);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getOrders({ eventId, limit: 200 });
      setOrders(res.orders);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to load barista queue';
      showToast('Failed to Load Orders', msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [eventId, showToast]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const handleOrderRealtimeEvent = useCallback(
    (rawEvent: OrderEvent, source: 'queue' | 'order') => {
      if (!rawEvent.orderId) return;

      if (source === 'queue' && rawEvent.type === 'ORDER_QUEUED') {
        const queuedOrder: Order = {
          orderId: rawEvent.orderId,
          attendeeId: rawEvent.data?.attendeeId || 'attendee',
          eventId: rawEvent.data?.eventId || eventId,
          status: 'QUEUED',
          orderDetails: rawEvent.data?.orderDetails || {
            drinkType: 'latte',
            size: 'medium',
            customizations: [],
          },
          timestamps: {
            placed: rawEvent.timestamp,
            queued: rawEvent.timestamp,
          },
          createdAt: rawEvent.timestamp,
        };
        setOrders((prev) => {
          const exists = prev.some((o) => o.orderId === rawEvent.orderId);
          if (exists) {
            return prev.map((o) =>
              o.orderId === rawEvent.orderId
                ? mergeOrderEvent(o, rawEvent)
                : o,
            );
          }
          showToast(
            'New Order in Queue',
            `#${shortId(rawEvent.orderId)} — ${capitalizeWord(
              queuedOrder.orderDetails.size,
            )} ${capitalizeWord(queuedOrder.orderDetails.drinkType)}`,
            'info',
          );
          return [queuedOrder, ...prev];
        });
      } else {
        setOrders((prev) =>
          prev.map((o) =>
            o.orderId === rawEvent.orderId ? mergeOrderEvent(o, rawEvent) : o,
          ),
        );
      }

      // Sync authoritative order object from API
      void api
        .getOrder(rawEvent.orderId)
        .then((fresh) => upsertOrder(fresh))
        .catch(() => {});
    },
    [eventId, showToast, upsertOrder],
  );

  // Subscribe to barista queue channel
  useEffect(() => {
    realtimeClient.connect();
    const unsubscribe = realtimeClient.subscribe(
      CHANNELS.baristaQueue,
      (event) => {
        if (event.type === 'STORE_STATUS_CHANGED') return;
        handleOrderRealtimeEvent(event as OrderEvent, 'queue');
      },
    );

    return () => {
      unsubscribe();
    };
  }, [handleOrderRealtimeEvent]);

  // Dynamically subscribe to each active order's /coffee-ordering/orders/{orderId} channel
  const activeOrderIdsKey = useMemo(() => {
    return orders
      .filter(
        (o) =>
          o.status === 'PENDING' ||
          o.status === 'QUEUED' ||
          o.status === 'ACCEPTED',
      )
      .map((o) => o.orderId)
      .sort()
      .join(',');
  }, [orders]);

  useEffect(() => {
    const activeIds = new Set(
      activeOrderIdsKey ? activeOrderIdsKey.split(',') : [],
    );
    const map = activeSubsRef.current;

    // Unsubscribe orders no longer active
    for (const [orderId, unsub] of map.entries()) {
      if (!activeIds.has(orderId)) {
        unsub();
        map.delete(orderId);
      }
    }

    // Subscribe newly active orders
    for (const orderId of activeIds) {
      if (!map.has(orderId)) {
        const unsub = realtimeClient.subscribe(
          CHANNELS.order(orderId),
          (event) => {
            if (event.type === 'STORE_STATUS_CHANGED') return;
            handleOrderRealtimeEvent(event as OrderEvent, 'order');
          },
        );
        map.set(orderId, unsub);
      }
    }
  }, [activeOrderIdsKey, handleOrderRealtimeEvent]);

  // Cleanup all order channel subscriptions on unmount
  useEffect(() => {
    const map = activeSubsRef.current;
    return () => {
      for (const unsub of map.values()) {
        unsub();
      }
      map.clear();
    };
  }, []);

  const handleToggleStore = async () => {
    if (!config) return;
    const nextOpen = !config.storeOpen;
    setTogglingStore(true);
    try {
      await api.updateStoreStatus(eventId, nextOpen);
      setStoreOpenLocal(nextOpen);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to update store status';
      showToast('Store Status Update Failed', msg, 'error');
    } finally {
      setTogglingStore(false);
    }
  };

  const handleAccept = async (orderId: string) => {
    if (busyAction) return;
    setBusyAction(`accept:${orderId}`);
    try {
      await api.acceptOrder(orderId, baristaId);
      const fresh = await api.getOrder(orderId);
      upsertOrder(fresh);
      showToast('Order Accepted', `#${shortId(orderId)} is now in progress`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to accept order';
      if (msg.includes('400') || msg.includes('already') || msg.includes('accepted')) {
        const fresh = await api.getOrder(orderId).catch(() => null);
        if (fresh) upsertOrder(fresh);
        return;
      }
      showToast('Accept Failed', msg, 'error');
      void loadOrders();
    } finally {
      setBusyAction(null);
    }
  };

  const handleComplete = async (orderId: string) => {
    setBusyAction(`complete:${orderId}`);
    try {
      await api.completeOrder(orderId, baristaId);
      const fresh = await api.getOrder(orderId);
      upsertOrder(fresh);
      showToast('Order Ready', `#${shortId(orderId)} marked as completed`, 'success');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to complete order';
      showToast('Complete Failed', msg, 'error');
      void loadOrders();
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancel = async (orderId: string, reason: string) => {
    setBusyAction(`cancel:${orderId}`);
    try {
      await api.cancelOrder(orderId, reason, 'barista');
      const fresh = await api.getOrder(orderId);
      upsertOrder(fresh);
      showToast('Order Cancelled', `#${shortId(orderId)} was cancelled`, 'warning');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to cancel order';
      showToast('Cancellation Failed', msg, 'error');
      void loadOrders();
    } finally {
      setBusyAction(null);
    }
  };

  const clearFilters = () => {
    setSearchQuery('');
    setDrinkFilter('all');
    setSizeFilter('all');
    setStatusFilter('all');
  };

  const hasFilters =
    searchQuery.trim() !== '' ||
    drinkFilter !== 'all' ||
    sizeFilter !== 'all' ||
    statusFilter !== 'all';

  // Stats
  const stats = useMemo(() => {
    let queued = 0;
    let inProgress = 0;
    let completedToday = 0;
    const completionDurations: number[] = [];

    for (const o of orders) {
      if (o.status === 'QUEUED') queued += 1;
      if (o.status === 'ACCEPTED') inProgress += 1;
      if (o.status === 'COMPLETED') {
        if (isSameUtcDay(o.timestamps?.completed || o.updatedAt)) {
          completedToday += 1;
        }
        const dur = getOrderDurationMs(o);
        if (dur !== null) completionDurations.push(dur);
      }
    }

    const avgMs =
      completionDurations.length > 0
        ? completionDurations.reduce((acc, v) => acc + v, 0) /
          completionDurations.length
        : null;

    return {
      queued,
      inProgress,
      completedToday,
      avgCompletion: avgMs !== null ? formatDurationMs(avgMs) : '—',
    };
  }, [orders]);

  const tabOrders = useMemo(() => {
    const activeStatuses = new Set<OrderStatus>(['QUEUED', 'ACCEPTED']);
    const historyStatuses = new Set<OrderStatus>(['COMPLETED', 'CANCELLED']);

    return orders
      .filter((o) =>
        activeTab === 'active'
          ? activeStatuses.has(o.status)
          : historyStatuses.has(o.status),
      )
      .filter((o) => {
        if (drinkFilter !== 'all' && o.orderDetails.drinkType !== drinkFilter) {
          return false;
        }
        if (sizeFilter !== 'all' && o.orderDetails.size !== sizeFilter) {
          return false;
        }
        if (statusFilter !== 'all' && o.status !== statusFilter) {
          return false;
        }
        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          return (
            o.orderId.toLowerCase().includes(q) ||
            o.attendeeId.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => {
        const aTs = new Date(a.timestamps?.placed || a.createdAt || 0).getTime();
        const bTs = new Date(b.timestamps?.placed || b.createdAt || 0).getTime();
        // Active queue: oldest first (FIFO); History: newest first
        return activeTab === 'active' ? aTs - bTs : bTs - aTs;
      });
  }, [orders, activeTab, drinkFilter, sizeFilter, statusFilter, searchQuery]);

  const activeCount = useMemo(
    () =>
      orders.filter((o) => o.status === 'QUEUED' || o.status === 'ACCEPTED')
        .length,
    [orders],
  );

  const historyCount = useMemo(
    () =>
      orders.filter((o) => o.status === 'COMPLETED' || o.status === 'CANCELLED')
        .length,
    [orders],
  );

  const storeOpen = config?.storeOpen ?? true;

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      {/* Barista Header Bar */}
      <div className="mb-6 flex flex-col gap-4 rounded-2xl border border-[#D4A574]/40 bg-white p-5 shadow-sm shadow-[#4A2C2A]/5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              className="text-2xl font-bold text-[#4A2C2A]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Barista Station
            </h1>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F5EDE4] px-3 py-1 font-mono text-xs font-medium text-[#4A2C2A]">
              <ChefHat className="h-3.5 w-3.5 text-[#6F4E37]" />
              {baristaId}
            </span>
          </div>
          <p className="mt-1 text-xs text-[#6F4E37]">
            Real-time queue management for{' '}
            <span className="font-semibold text-[#4A2C2A]">
              {config?.eventName || eventId}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadOrders()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#D4A574]/60 bg-white px-3.5 py-2 text-xs font-semibold text-[#4A2C2A] transition hover:bg-[#F5EDE4]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>

          <button
            type="button"
            disabled={!config || togglingStore}
            onClick={handleToggleStore}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold shadow-sm transition disabled:opacity-50 ${
              storeOpen
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : 'bg-emerald-700 text-white hover:bg-emerald-800'
            }`}
          >
            {togglingStore ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Power className="h-3.5 w-3.5" />
            )}
            {storeOpen ? 'Close Store' : 'Open Store'}
          </button>
        </div>
      </div>

      {/* Stats Bar */}
      <section className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        {[
          {
            label: 'In Queue',
            value: String(stats.queued),
            icon: Clock,
            accent: 'bg-[#F5EDE4] text-[#6F4E37]',
          },
          {
            label: 'In Progress',
            value: String(stats.inProgress),
            icon: Flame,
            accent: 'bg-sky-50 text-sky-700',
          },
          {
            label: 'Completed Today',
            value: String(stats.completedToday),
            icon: CheckCircle2,
            accent: 'bg-emerald-50 text-emerald-700',
          },
          {
            label: 'Avg. Completion Time',
            value: stats.avgCompletion,
            icon: Timer,
            accent: 'bg-amber-50 text-amber-700',
          },
        ].map((stat) => {
          const Icon = stat.icon;
          return (
            <div
              key={stat.label}
              className="flex items-center gap-3.5 rounded-2xl border border-[#D4A574]/35 bg-white p-4 shadow-xs"
            >
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${stat.accent}`}
              >
                <Icon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-[#6F4E37]">
                  {stat.label}
                </p>
                <p className="mt-0.5 text-xl font-bold text-[#4A2C2A]">
                  {stat.value}
                </p>
              </div>
            </div>
          );
        })}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Sidebar Filters */}
        <aside className="rounded-2xl border border-[#D4A574]/35 bg-white p-5 shadow-sm shadow-[#4A2C2A]/5 lg:col-span-3">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-[#4A2C2A]">
              <Filter className="h-4 w-4 text-[#6F4E37]" />
              Filters
            </div>
            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#6F4E37] hover:text-[#4A2C2A]"
              >
                <RotateCcw className="h-3 w-3" />
                Clear
              </button>
            )}
          </div>

          <div className="space-y-4">
            {/* Search */}
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#6F4E37]">
                Order or Attendee ID
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6F4E37]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search ID..."
                  className="w-full rounded-xl border border-[#EBDDCB] bg-[#F5EDE4]/30 py-2 pl-8 pr-3 text-xs text-[#2C1810] outline-none transition focus:border-[#D4A574] focus:bg-white"
                />
              </div>
            </div>

            {/* Drink Type */}
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#6F4E37]">
                Drink Type
              </label>
              <select
                value={drinkFilter}
                onChange={(e) => setDrinkFilter(e.target.value)}
                className="w-full rounded-xl border border-[#EBDDCB] bg-[#F5EDE4]/30 px-3 py-2 text-xs text-[#2C1810] outline-none focus:border-[#D4A574] focus:bg-white"
              >
                <option value="all">All Drinks</option>
                {DRINK_OPTIONS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Size */}
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#6F4E37]">
                Size
              </label>
              <select
                value={sizeFilter}
                onChange={(e) => setSizeFilter(e.target.value)}
                className="w-full rounded-xl border border-[#EBDDCB] bg-[#F5EDE4]/30 px-3 py-2 text-xs text-[#2C1810] outline-none focus:border-[#D4A574] focus:bg-white"
              >
                <option value="all">All Sizes</option>
                {SIZE_OPTIONS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({s.ounces})
                  </option>
                ))}
              </select>
            </div>

            {/* Status */}
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#6F4E37]">
                Status
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full rounded-xl border border-[#EBDDCB] bg-[#F5EDE4]/30 px-3 py-2 text-xs text-[#2C1810] outline-none focus:border-[#D4A574] focus:bg-white"
              >
                <option value="all">All in Tab</option>
                {activeTab === 'active' ? (
                  <>
                    <option value="QUEUED">Queued</option>
                    <option value="ACCEPTED">Preparing (Accepted)</option>
                  </>
                ) : (
                  <>
                    <option value="COMPLETED">Completed</option>
                    <option value="CANCELLED">Cancelled</option>
                  </>
                )}
              </select>
            </div>

            <button
              type="button"
              onClick={clearFilters}
              disabled={!hasFilters}
              className="w-full rounded-xl border border-[#EBDDCB] bg-[#F5EDE4]/60 px-3 py-2 text-xs font-semibold text-[#4A2C2A] transition hover:bg-[#F5EDE4] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Clear Filters
            </button>
          </div>
        </aside>

        {/* Main Queue / History Area */}
        <section className="lg:col-span-9">
          {/* Tabs */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-[#D4A574]/40 bg-white p-1 shadow-xs">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('active');
                  setStatusFilter('all');
                }}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
                  activeTab === 'active'
                    ? 'bg-[#4A2C2A] text-white'
                    : 'text-[#6F4E37] hover:text-[#4A2C2A]'
                }`}
              >
                <Coffee className="h-3.5 w-3.5" />
                Active Orders
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] ${
                    activeTab === 'active'
                      ? 'bg-[#D4A574] text-[#2C1810]'
                      : 'bg-[#F5EDE4] text-[#4A2C2A]'
                  }`}
                >
                  {activeCount}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('history');
                  setStatusFilter('all');
                }}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
                  activeTab === 'history'
                    ? 'bg-[#4A2C2A] text-white'
                    : 'text-[#6F4E37] hover:text-[#4A2C2A]'
                }`}
              >
                <History className="h-3.5 w-3.5" />
                Order History
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] ${
                    activeTab === 'history'
                      ? 'bg-[#D4A574] text-[#2C1810]'
                      : 'bg-[#F5EDE4] text-[#4A2C2A]'
                  }`}
                >
                  {historyCount}
                </span>
              </button>
            </div>

            <span className="text-xs text-[#6F4E37]">
              Showing {tabOrders.length} order{tabOrders.length === 1 ? '' : 's'}
            </span>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="h-48 animate-pulse rounded-2xl border border-[#EBDDCB] bg-white/75"
                />
              ))}
            </div>
          ) : tabOrders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#D4A574]/60 bg-white p-12 text-center">
              <Coffee className="mx-auto h-10 w-10 text-[#D4A574]" />
              <h3
                className="mt-3 text-lg font-bold text-[#4A2C2A]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {activeTab === 'active'
                  ? 'No active orders right now'
                  : 'No completed or cancelled orders match'}
              </h3>
              <p className="mt-1 text-xs text-[#6F4E37]">
                {hasFilters
                  ? 'Try adjusting or clearing your sidebar filters.'
                  : activeTab === 'active'
                    ? 'New orders will appear here automatically as attendees place them.'
                    : 'Completed and cancelled orders will appear here.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {tabOrders.map((order) => (
                <BaristaOrderCard
                  key={order.orderId}
                  order={order}
                  busyAction={busyAction}
                  onAccept={handleAccept}
                  onComplete={handleComplete}
                  onCancel={handleCancel}
                  onViewHistory={(id) => setHistoryModalOrderId(id)}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      <ExecutionHistoryModal
        orderId={historyModalOrderId}
        onClose={() => setHistoryModalOrderId(null)}
      />
    </main>
  );
}
