import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Coffee,
  RefreshCw,
  Store,
  UserRound,
} from 'lucide-react';
import { OrderForm } from '../components/OrderForm';
import { OrderHistory } from '../components/OrderHistory';
import { OrderStatus } from '../components/OrderStatus';
import { useStore } from '../context/StoreContext';
import { useToast } from '../context/ToastContext';
import { api } from '../services/api';
import { realtimeClient } from '../services/websocket';
import type { DrinkSize, DrinkType, Order, OrderEvent } from '../types';
import { CHANNELS } from '../utils/constants';
import { getOrCreateAttendeeId } from '../utils/storage';

function isInFlight(order: Order | null): boolean {
  if (!order) return false;
  return (
    order.status === 'PENDING' ||
    order.status === 'QUEUED' ||
    order.status === 'ACCEPTED'
  );
}

function applyOrderEvent(existing: Order, event: OrderEvent): Order {
  const nextTimestamps = { ...(existing.timestamps ?? {}) };
  let nextStatus = existing.status;
  let nextBaristaId = existing.baristaId;
  let nextReason = existing.cancellationReason;
  let nextCancelledBy = existing.cancelledBy;

  switch (event.type) {
    case 'ORDER_PLACED':
      nextTimestamps.placed = nextTimestamps.placed || event.timestamp;
      break;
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

export function AttendeeView() {
  const [attendeeId] = useState(() => getOrCreateAttendeeId());
  const { eventId, config, configError, refreshConfig } = useStore();
  const { showToast } = useToast();

  const [orders, setOrders] = useState<Order[]>([]);
  const [trackedOrder, setTrackedOrder] = useState<Order | null>(null);
  const [completedCount, setCompletedCount] = useState(0);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const loadAttendeeData = useCallback(async () => {
    setLoadingOrders(true);
    try {
      const [ordersRes, countRes] = await Promise.all([
        api.getOrders({ eventId, limit: 30 }),
        api.getOrderCount(attendeeId, eventId),
      ]);

      const myOrders = ordersRes.orders
        .filter((o) => o.attendeeId === attendeeId)
        .sort((a, b) => {
          const aTs = new Date(
            a.timestamps?.placed || a.createdAt || 0,
          ).getTime();
          const bTs = new Date(
            b.timestamps?.placed || b.createdAt || 0,
          ).getTime();
          return bTs - aTs;
        });

      setOrders(myOrders);
      setCompletedCount(countRes.count);

      const active = myOrders.find((o) => isInFlight(o)) ?? null;
      if (active) {
        setTrackedOrder(active);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to load your orders';
      showToast('Could not refresh orders', msg, 'error');
    } finally {
      setLoadingOrders(false);
    }
  }, [attendeeId, eventId, showToast]);

  useEffect(() => {
    void loadAttendeeData();
  }, [loadAttendeeData]);

  const trackedOrderId = trackedOrder?.orderId ?? null;

  // Subscribe to active/tracked order channel
  useEffect(() => {
    if (!trackedOrderId) return;
    realtimeClient.connect();

    const unsubscribe = realtimeClient.subscribe(
      CHANNELS.order(trackedOrderId),
      (rawEvent) => {
        if (rawEvent.type === 'STORE_STATUS_CHANGED') return;
        const event = rawEvent as OrderEvent;
        if (event.orderId !== trackedOrderId) return;

        setTrackedOrder((prev) =>
          prev && prev.orderId === event.orderId
            ? applyOrderEvent(prev, event)
            : prev,
        );
        setOrders((prev) =>
          prev.map((o) =>
            o.orderId === event.orderId ? applyOrderEvent(o, event) : o,
          ),
        );

        if (event.type === 'ORDER_ACCEPTED') {
          showToast(
            'Barista Started Your Drink!',
            event.data?.baristaId
              ? `${event.data.baristaId} is preparing your order.`
              : 'Your drink is now being prepared.',
            'info',
          );
        } else if (event.type === 'ORDER_COMPLETED') {
          showToast(
            'Your Coffee is Ready!',
            'Head over to the pickup counter to grab your cup.',
            'success',
            6000,
          );
          void api
            .getOrderCount(attendeeId, eventId)
            .then((res) => setCompletedCount(res.count))
            .catch(() => {});
        } else if (event.type === 'ORDER_CANCELLED') {
          showToast(
            'Order Cancelled',
            event.data?.reason || 'Your order was cancelled.',
            'warning',
          );
        }

        // Sync full server record so timestamps/phase stay authoritative
        void api
          .getOrder(event.orderId)
          .then((fresh) => {
            setTrackedOrder((prev) =>
              prev && prev.orderId === fresh.orderId ? fresh : prev,
            );
            setOrders((prev) => {
              const exists = prev.some((o) => o.orderId === fresh.orderId);
              if (!exists) return [fresh, ...prev];
              return prev.map((o) => (o.orderId === fresh.orderId ? fresh : o));
            });
          })
          .catch(() => {});
      },
    );

    return () => {
      unsubscribe();
    };
  }, [trackedOrderId, attendeeId, eventId, showToast]);

  const handlePlaceOrder = async (payload: {
    drinkType: DrinkType;
    size: DrinkSize;
    customizations: string[];
  }) => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const response = await api.placeOrder({
        attendeeId,
        eventId,
        orderDetails: {
          drinkType: payload.drinkType,
          size: payload.size,
          customizations: payload.customizations,
        },
      });

      const nowIso = new Date().toISOString();
      const optimistic: Order = {
        orderId: response.orderId,
        attendeeId,
        eventId,
        status: response.status,
        orderDetails: {
          drinkType: payload.drinkType,
          size: payload.size,
          customizations: payload.customizations,
        },
        timestamps: {
          placed: nowIso,
        },
        createdAt: nowIso,
      };

      setTrackedOrder(optimistic);
      setOrders((prev) => [
        optimistic,
        ...prev.filter((o) => o.orderId !== optimistic.orderId),
      ]);

      // Fetch authoritative order state shortly after 202 response
      window.setTimeout(() => {
        void api
          .getOrder(response.orderId)
          .then((fresh) => {
            setTrackedOrder((prev) =>
              prev && prev.orderId === fresh.orderId ? fresh : prev,
            );
            setOrders((prev) =>
              prev.map((o) => (o.orderId === fresh.orderId ? fresh : o)),
            );
          })
          .catch(() => {});
      }, 350);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to place your order';
      setSubmitError(msg);
      showToast('Order Could Not Be Placed', msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelOrder = async (orderId: string, reason: string) => {
    setCancelling(true);
    try {
      await api.cancelOrder(orderId, reason, 'attendee');
      const fresh = await api.getOrder(orderId);
      setTrackedOrder(fresh);
      setOrders((prev) =>
        prev.map((o) => (o.orderId === fresh.orderId ? fresh : o)),
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to cancel the order';
      showToast('Cancellation Failed', msg, 'error');
    } finally {
      setCancelling(false);
    }
  };

  const storeOpen = config?.storeOpen ?? true;
  const maxOrders = config?.maxOrdersPerAttendee ?? 3;
  const activeInFlight = isInFlight(trackedOrder);

  const historyOrders = useMemo(() => {
    if (!trackedOrder) return orders;
    return orders.filter((o) => o.orderId !== trackedOrder.orderId);
  }, [orders, trackedOrder]);

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      {/* Attendee Top Strip */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1
            className="text-2xl font-bold text-[#4A2C2A] sm:text-3xl"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {config?.eventName || 'Coffee Shop'}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#6F4E37]">
            <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-mono ring-1 ring-[#D4A574]/40">
              <UserRound className="h-3.5 w-3.5 text-[#6F4E37]" />
              {attendeeId}
            </span>
            {config?.openingTime && config?.closingTime && (
              <span>
                Hours: {config.openingTime} – {config.closingTime}
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            void refreshConfig();
            void loadAttendeeData();
          }}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#D4A574]/50 bg-white px-3.5 py-2 text-xs font-semibold text-[#4A2C2A] shadow-xs transition hover:bg-[#F5EDE4]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      {configError && (
        <div className="mb-6 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">Backend connection warning</p>
            <p className="mt-0.5 text-xs text-amber-800">{configError}</p>
          </div>
        </div>
      )}

      {/* Store Closed Banner */}
      {config && !config.storeOpen && (
        <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-[#4A2C2A]/20 bg-gradient-to-r from-[#4A2C2A] to-[#6F4E37] p-5 text-[#F5EDE4] shadow-md sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-[#D4A574]">
              <Store className="h-6 w-6" />
            </div>
            <div>
              <h2
                className="text-lg font-bold text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                The Espresso Bar is Currently Closed
              </h2>
              <p className="mt-0.5 text-xs text-[#E8C9A6] sm:text-sm">
                New orders are paused for now. You can still check your past
                orders or wait here — the page will update automatically as soon
                as a barista opens the store.
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left / Primary Column */}
        <div className="space-y-6 lg:col-span-7">
          {trackedOrder && (
            <OrderStatus
              order={trackedOrder}
              cancelling={cancelling}
              onCancelOrder={handleCancelOrder}
              onStartNewOrder={() => setTrackedOrder(null)}
            />
          )}

          {(!trackedOrder || !activeInFlight) && (
            <OrderForm
              storeOpen={storeOpen}
              completedCount={completedCount}
              maxOrdersPerAttendee={maxOrders}
              submitting={submitting}
              hasActiveOrder={activeInFlight}
              errorMessage={submitError}
              onSubmit={handlePlaceOrder}
            />
          )}

          {trackedOrder && activeInFlight && (
            <div className="flex items-center gap-3 rounded-2xl border border-[#D4A574]/40 bg-white/75 px-5 py-4 text-xs text-[#6F4E37]">
              <Coffee className="h-4 w-4 shrink-0 text-[#4A2C2A]" />
              <span>
                You already have an active order in progress. Once it is ready
                or cancelled, you can place another drink here.
              </span>
            </div>
          )}
        </div>

        {/* Right / History Column */}
        <div className="lg:col-span-5">
          <OrderHistory
            orders={historyOrders}
            completedCount={completedCount}
            maxOrdersPerAttendee={maxOrders}
            loading={loadingOrders}
          />
        </div>
      </div>
    </main>
  );
}
