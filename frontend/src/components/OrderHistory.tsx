import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Coffee,
  History,
} from 'lucide-react';
import type { Order } from '../types';
import {
  capitalizeWord,
  formatDrinkLabel,
  formatDurationMs,
  formatShortTime,
  formatTime,
  getOrderDurationMs,
  getOrderStartIso,
  shortId,
  STATUS_META,
} from '../utils/format';

interface OrderHistoryProps {
  orders: Order[];
  completedCount: number;
  maxOrdersPerAttendee: number;
  loading: boolean;
}

export function OrderHistory({
  orders,
  completedCount,
  maxOrdersPerAttendee,
  loading,
}: OrderHistoryProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const toggleExpand = (orderId: string) => {
    setExpandedIds((prev) => ({ ...prev, [orderId]: !prev[orderId] }));
  };

  return (
    <section className="rounded-2xl border border-[#D4A574]/35 bg-white p-5 shadow-sm shadow-[#4A2C2A]/5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-[#6F4E37]" />
          <h2
            className="text-lg font-bold text-[#4A2C2A]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Your Order History
          </h2>
        </div>
        <span className="inline-flex items-center rounded-full bg-[#4A2C2A] px-3 py-1 text-xs font-semibold text-[#F5EDE4]">
          {completedCount} / {maxOrdersPerAttendee} completed today
        </span>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div
              key={i}
              className="h-16 animate-pulse rounded-xl bg-[#F5EDE4]/70"
            />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#D4A574]/50 bg-[#F5EDE4]/30 p-8 text-center">
          <Coffee className="mx-auto h-8 w-8 text-[#D4A574]" />
          <p className="mt-2 text-sm font-medium text-[#4A2C2A]">
            No past orders yet
          </p>
          <p className="mt-1 text-xs text-[#6F4E37]">
            Your handcrafted drinks will appear here once ordered.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {orders.map((order) => {
            const expanded = Boolean(expandedIds[order.orderId]);
            const meta = STATUS_META[order.status];
            const durationMs = getOrderDurationMs(order);
            const startIso = getOrderStartIso(order);

            return (
              <div
                key={order.orderId}
                className="overflow-hidden rounded-xl border border-[#EBDDCB] bg-[#F5EDE4]/25 transition hover:border-[#D4A574]"
              >
                <button
                  type="button"
                  onClick={() => toggleExpand(order.orderId)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#2C1810]">
                        {capitalizeWord(order.orderDetails.size)}{' '}
                        {formatDrinkLabel(order.orderDetails.drinkType)}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`}
                        />
                        {meta.label}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6F4E37]">
                      <span className="font-mono">
                        #{shortId(order.orderId)}
                      </span>
                      <span>{formatShortTime(startIso)}</span>
                      {durationMs !== null && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {formatDurationMs(durationMs)}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="rounded-lg p-1 text-[#6F4E37] hover:bg-[#EBDDCB]/60">
                    {expanded ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </span>
                </button>

                {expanded && (
                  <div className="border-t border-[#EBDDCB] bg-white px-4 py-3.5 text-xs">
                    {/* Customizations */}
                    <div className="mb-3">
                      <p className="font-semibold text-[#6F4E37]">
                        Customizations
                      </p>
                      {order.orderDetails.customizations &&
                      order.orderDetails.customizations.length > 0 ? (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {order.orderDetails.customizations.map((c) => (
                            <span
                              key={c}
                              className="rounded-full bg-[#F5EDE4] px-2.5 py-0.5 text-[11px] font-medium text-[#4A2C2A]"
                            >
                              {capitalizeWord(c)}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-1 text-[#6F4E37]/80">
                          Classic preparation (none)
                        </p>
                      )}
                    </div>

                    {/* Timestamps Timeline */}
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {[
                        { label: 'Placed', ts: order.timestamps?.placed },
                        { label: 'Queued', ts: order.timestamps?.queued },
                        { label: 'Accepted', ts: order.timestamps?.accepted },
                        order.status === 'CANCELLED'
                          ? {
                              label: 'Cancelled',
                              ts: order.timestamps?.cancelled,
                            }
                          : {
                              label: 'Completed',
                              ts: order.timestamps?.completed,
                            },
                      ].map((item) => (
                        <div
                          key={item.label}
                          className="rounded-lg bg-[#F5EDE4]/50 px-2.5 py-2"
                        >
                          <p className="text-[10px] font-semibold uppercase text-[#6F4E37]">
                            {item.label}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] font-medium text-[#2C1810]">
                            {formatTime(item.ts)}
                          </p>
                        </div>
                      ))}
                    </div>

                    {/* Cancellation details or barista */}
                    {order.status === 'CANCELLED' && (
                      <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-900">
                        <span className="font-semibold">
                          Cancelled
                          {order.cancelledBy ? ` by ${order.cancelledBy}` : ''}:
                        </span>{' '}
                        {order.cancellationReason || 'No reason provided'}
                      </div>
                    )}

                    {order.baristaId && order.status !== 'CANCELLED' && (
                      <p className="mt-3 text-[#6F4E37]">
                        Barista:{' '}
                        <span className="font-mono font-medium text-[#2C1810]">
                          {order.baristaId}
                        </span>
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
