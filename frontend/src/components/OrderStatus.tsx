import { useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Clock,
  Coffee,
  Loader2,
  PartyPopper,
  Plus,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { Order, OrderStatus as OrderStatusType } from '../types';
import {
  capitalizeWord,
  formatClockTimer,
  formatDrinkLabel,
  formatDurationMs,
  formatTime,
  getOrderDurationMs,
  getOrderStartIso,
  shortId,
  STATUS_META,
} from '../utils/format';

interface OrderStatusProps {
  order: Order;
  cancelling: boolean;
  onCancelOrder: (orderId: string, reason: string) => Promise<void>;
  onStartNewOrder: () => void;
}

interface StepDefinition {
  key: 'placed' | 'queued' | 'accepted' | 'completed';
  label: string;
  description: string;
}

const STEPS: StepDefinition[] = [
  {
    key: 'placed',
    label: 'Placed',
    description: 'Order received & validating',
  },
  {
    key: 'queued',
    label: 'Queued',
    description: 'Waiting in barista queue',
  },
  {
    key: 'accepted',
    label: 'Preparing',
    description: 'Barista crafting your cup',
  },
  {
    key: 'completed',
    label: 'Ready',
    description: 'Ready at the pickup counter',
  },
];

function getStepIndex(status: OrderStatusType): number {
  switch (status) {
    case 'PENDING':
      return 0;
    case 'QUEUED':
      return 1;
    case 'ACCEPTED':
      return 2;
    case 'COMPLETED':
      return 3;
    case 'CANCELLED':
      return -1;
  }
}

export function OrderStatus({
  order,
  cancelling,
  onCancelOrder,
  onStartNewOrder,
}: OrderStatusProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelReason, setCancelReason] = useState('Changed my mind');

  const isTerminal =
    order.status === 'COMPLETED' || order.status === 'CANCELLED';
  const canCancel = order.status === 'PENDING' || order.status === 'QUEUED';

  useEffect(() => {
    if (isTerminal) return;
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isTerminal]);

  const startIso = getOrderStartIso(order);
  const startMs = startIso ? new Date(startIso).getTime() : nowMs;
  const elapsedMs = Math.max(0, nowMs - startMs);
  const finalDurationMs = getOrderDurationMs(order);

  const activeStepIdx = getStepIndex(order.status);
  const statusMeta = STATUS_META[order.status];

  const handleConfirmCancel = async () => {
    await onCancelOrder(
      order.orderId,
      cancelReason.trim() || 'Cancelled by attendee',
    );
    setShowCancelForm(false);
  };

  return (
    <div className="rounded-2xl border border-[#D4A574]/40 bg-white p-5 shadow-sm shadow-[#4A2C2A]/5 sm:p-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#F5EDE4] pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusMeta.badgeClass}`}
            >
              <span className={`h-2 w-2 rounded-full ${statusMeta.dotClass}`} />
              {statusMeta.label}
            </span>
            <span className="font-mono text-xs text-[#6F4E37]">
              #{shortId(order.orderId)}
            </span>
          </div>
          <h2
            className="mt-2 text-xl font-bold text-[#4A2C2A]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {capitalizeWord(order.orderDetails.size)}{' '}
            {formatDrinkLabel(order.orderDetails.drinkType)}
          </h2>
          {order.orderDetails.customizations &&
            order.orderDetails.customizations.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {order.orderDetails.customizations.map((c) => (
                  <span
                    key={c}
                    className="rounded-full bg-[#F5EDE4] px-2.5 py-0.5 text-xs font-medium text-[#6F4E37]"
                  >
                    {capitalizeWord(c)}
                  </span>
                ))}
              </div>
            )}
        </div>

        {/* Elapsed Timer */}
        <div className="flex items-center gap-2 rounded-xl bg-[#F5EDE4] px-3.5 py-2 text-[#4A2C2A]">
          <Clock className="h-4 w-4 text-[#6F4E37]" />
          <div className="text-right">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6F4E37]">
              {isTerminal ? 'Total Time' : 'Elapsed'}
            </p>
            <p className="font-mono text-sm font-bold">
              {isTerminal && finalDurationMs !== null
                ? formatDurationMs(finalDurationMs)
                : formatClockTimer(elapsedMs)}
            </p>
          </div>
        </div>
      </div>

      {/* Completion Celebration Banner */}
      {order.status === 'COMPLETED' && (
        <div className="mt-5 flex flex-col gap-3 rounded-xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-[#F5EDE4]/60 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
              <PartyPopper className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-emerald-950">
                Your drink is ready for pickup!
              </p>
              <p className="mt-0.5 text-xs text-emerald-800">
                {order.baristaId
                  ? `Crafted by ${order.baristaId}`
                  : 'Freshly prepared at the espresso bar'}
                {finalDurationMs !== null
                  ? ` in ${formatDurationMs(finalDurationMs)}`
                  : ''}
                .
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onStartNewOrder}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#4A2C2A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#341D1B]"
          >
            <Plus className="h-3.5 w-3.5" />
            Order Another
          </button>
        </div>
      )}

      {/* Cancellation Banner */}
      {order.status === 'CANCELLED' && (
        <div className="mt-5 flex flex-col gap-3 rounded-xl border border-rose-200 bg-rose-50/80 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white">
              <XCircle className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-bold text-rose-950">
                  Order Cancelled
                </p>
                {order.cancelledBy && (
                  <span className="rounded-full bg-rose-200/70 px-2 py-0.5 text-[11px] font-semibold uppercase text-rose-900">
                    By {order.cancelledBy}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-rose-800">
                {order.cancellationReason || 'This order was cancelled.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onStartNewOrder}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#4A2C2A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#341D1B]"
          >
            <Plus className="h-3.5 w-3.5" />
            Place New Order
          </button>
        </div>
      )}

      {/* 4-Stage Progress Stepper */}
      <div className="mt-6">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 sm:gap-2">
          {STEPS.map((step, idx) => {
            const ts = order.timestamps?.[step.key];
            const reached =
              order.status !== 'CANCELLED'
                ? idx <= activeStepIdx || Boolean(ts)
                : Boolean(ts);
            const isCurrent =
              order.status !== 'CANCELLED' && idx === activeStepIdx;
            const isCompleted =
              order.status === 'COMPLETED' || (reached && !isCurrent);

            return (
              <div
                key={step.key}
                className={`relative rounded-xl border p-3 transition ${
                  isCurrent && order.status !== 'COMPLETED'
                    ? 'border-[#D4A574] bg-[#F5EDE4]/70 ring-1 ring-[#D4A574]'
                    : reached
                      ? 'border-emerald-200 bg-emerald-50/40'
                      : 'border-[#EBDDCB]/70 bg-[#F5EDE4]/20 opacity-65'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {isCompleted ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    ) : isCurrent ? (
                      <span className="relative flex h-4 w-4 items-center justify-center">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#D4A574] opacity-60" />
                        <Coffee className="relative h-3.5 w-3.5 text-[#4A2C2A]" />
                      </span>
                    ) : (
                      <span className="h-3.5 w-3.5 rounded-full border-2 border-[#D4A574]/60" />
                    )}
                    <span className="text-xs font-bold text-[#4A2C2A]">
                      {step.label}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-[#6F4E37]">
                    {ts ? formatTime(ts) : '—'}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-snug text-[#6F4E37]">
                  {step.description}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Preparing info */}
      {order.status === 'ACCEPTED' && order.baristaId && (
        <div className="mt-4 flex items-center gap-2 rounded-xl bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900">
          <Sparkles className="h-4 w-4 shrink-0 text-sky-600" />
          <span>
            Barista <strong className="font-mono">{order.baristaId}</strong> is
            preparing your drink right now.
          </span>
        </div>
      )}

      {/* Cancel Action while PENDING or QUEUED */}
      {canCancel && (
        <div className="mt-5 border-t border-[#F5EDE4] pt-4">
          {!showCancelForm ? (
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-[#6F4E37]">
                Need to make a change? You can cancel before a barista accepts.
              </p>
              <button
                type="button"
                onClick={() => setShowCancelForm(true)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
              >
                <Ban className="h-3.5 w-3.5" />
                Cancel Order
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3.5">
              <label className="block text-xs font-semibold text-rose-950">
                Cancellation Reason
              </label>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Optional reason..."
                  className="flex-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs text-[#2C1810] outline-none focus:border-rose-400"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={handleConfirmCancel}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
                  >
                    {cancelling && <Loader2 className="h-3 w-3 animate-spin" />}
                    Confirm Cancel
                  </button>
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={() => setShowCancelForm(false)}
                    className="rounded-lg px-3 py-1.5 text-xs font-medium text-[#6F4E37] hover:bg-white"
                  >
                    Keep Order
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
