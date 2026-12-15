import { useEffect, useState } from 'react';
import {
  Ban,
  Check,
  CheckCheck,
  Clock,
  Coffee,
  FileClock,
  Loader2,
  UserRound,
} from 'lucide-react';
import type { Order } from '../types';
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

interface BaristaOrderCardProps {
  order: Order;
  busyAction: string | null;
  onAccept: (orderId: string) => Promise<void>;
  onComplete: (orderId: string) => Promise<void>;
  onCancel: (orderId: string, reason: string) => Promise<void>;
  onViewHistory: (orderId: string) => void;
}

export function BaristaOrderCard({
  order,
  busyAction,
  onAccept,
  onComplete,
  onCancel,
  onViewHistory,
}: BaristaOrderCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('Unable to fulfill order');

  const isTerminal =
    order.status === 'COMPLETED' || order.status === 'CANCELLED';

  useEffect(() => {
    if (isTerminal) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isTerminal]);

  const startIso = getOrderStartIso(order);
  const startMs = startIso ? new Date(startIso).getTime() : nowMs;
  const liveElapsedMs = Math.max(0, nowMs - startMs);
  const finalDurationMs = getOrderDurationMs(order);
  const meta = STATUS_META[order.status];

  const isAccepting = busyAction === `accept:${order.orderId}`;
  const isCompleting = busyAction === `complete:${order.orderId}`;
  const isCancelling = busyAction === `cancel:${order.orderId}`;
  const isAnyBusy = Boolean(busyAction);

  const handleConfirmCancel = async () => {
    await onCancel(
      order.orderId,
      cancelReason.trim() || 'Cancelled by barista',
    );
    setCancelOpen(false);
  };

  return (
    <article className="flex flex-col justify-between rounded-2xl border border-[#D4A574]/35 bg-white p-5 shadow-sm shadow-[#4A2C2A]/5 transition hover:border-[#D4A574]">
      <div>
        {/* Card Header */}
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                {meta.label}
              </span>
              <span className="font-mono text-xs font-medium text-[#6F4E37]">
                #{shortId(order.orderId)}
              </span>
            </div>
            <h3
              className="mt-2 flex items-center gap-2 text-lg font-bold text-[#4A2C2A]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              <Coffee className="h-4 w-4 shrink-0 text-[#6F4E37]" />
              {capitalizeWord(order.orderDetails.size)}{' '}
              {formatDrinkLabel(order.orderDetails.drinkType)}
            </h3>
          </div>

          <div className="flex items-center gap-1.5 rounded-lg bg-[#F5EDE4] px-2.5 py-1.5 text-xs font-semibold text-[#4A2C2A]">
            <Clock className="h-3.5 w-3.5 text-[#6F4E37]" />
            <span className="font-mono">
              {isTerminal && finalDurationMs !== null
                ? formatDurationMs(finalDurationMs)
                : formatClockTimer(liveElapsedMs)}
            </span>
          </div>
        </div>

        {/* Attendee & Timestamps */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#6F4E37]">
          <span className="inline-flex items-center gap-1">
            <UserRound className="h-3.5 w-3.5" />
            <span className="font-mono">{order.attendeeId}</span>
          </span>
          <span>Placed {formatTime(startIso)}</span>
          {order.baristaId && (
            <span className="rounded bg-[#F5EDE4] px-1.5 py-0.5 font-mono text-[11px] text-[#4A2C2A]">
              {order.baristaId}
            </span>
          )}
        </div>

        {/* Customizations */}
        <div className="mt-3.5">
          {order.orderDetails.customizations &&
          order.orderDetails.customizations.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {order.orderDetails.customizations.map((item) => (
                <span
                  key={item}
                  className="rounded-full border border-[#D4A574]/40 bg-[#F5EDE4]/75 px-2.5 py-0.5 text-xs font-medium text-[#4A2C2A]"
                >
                  {capitalizeWord(item)}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs italic text-[#6F4E37]/75">
              Standard recipe — no customizations
            </p>
          )}
        </div>

        {/* Cancellation note */}
        {order.status === 'CANCELLED' && (
          <div className="mt-3.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
            <span className="font-semibold">
              Cancelled{order.cancelledBy ? ` (${order.cancelledBy})` : ''}:
            </span>{' '}
            {order.cancellationReason || 'No reason provided'}
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="mt-4 border-t border-[#F5EDE4] pt-4">
        {!cancelOpen ? (
          <div className="flex flex-wrap items-center gap-2">
            {order.status === 'QUEUED' && (
              <button
                type="button"
                disabled={isAnyBusy}
                onClick={() => onAccept(order.orderId)}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#4A2C2A] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#341D1B] disabled:opacity-50"
              >
                {isAccepting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5 text-[#D4A574]" />
                )}
                Accept Order
              </button>
            )}

            {order.status === 'ACCEPTED' && (
              <button
                type="button"
                disabled={isAnyBusy}
                onClick={() => onComplete(order.orderId)}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-50"
              >
                {isCompleting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCheck className="h-3.5 w-3.5" />
                )}
                Mark Ready
              </button>
            )}

            {(order.status === 'QUEUED' || order.status === 'ACCEPTED') && (
              <button
                type="button"
                disabled={isAnyBusy}
                onClick={() => setCancelOpen(true)}
                className="inline-flex items-center justify-center gap-1 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
              >
                <Ban className="h-3.5 w-3.5" />
                Cancel
              </button>
            )}

            {isTerminal && (
              <button
                type="button"
                onClick={() => onViewHistory(order.orderId)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#D4A574]/60 bg-[#F5EDE4]/60 px-3.5 py-2 text-xs font-semibold text-[#4A2C2A] transition hover:bg-[#F5EDE4]"
              >
                <FileClock className="h-3.5 w-3.5 text-[#6F4E37]" />
                View History
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-rose-950">
              Cancellation Reason
            </label>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Enter reason for cancelling..."
              className="w-full rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs text-[#2C1810] outline-none focus:border-rose-400"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isAnyBusy}
                onClick={handleConfirmCancel}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
              >
                {isCancelling && <Loader2 className="h-3 w-3 animate-spin" />}
                Confirm Cancel
              </button>
              <button
                type="button"
                disabled={isAnyBusy}
                onClick={() => setCancelOpen(false)}
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#6F4E37] hover:bg-white"
              >
                Back
              </button>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
