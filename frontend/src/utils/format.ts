import type { Order, OrderStatus } from '../types';

export function formatTime(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatShortTime(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0s';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds}s`;
  return `${minutes}m ${seconds.toString().padStart(2, '0')}s`;
}

export function formatClockTimer(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '00:00';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toString().padStart(2, '0')}:${seconds
    .toString()
    .padStart(2, '0')}`;
}

export function getOrderStartIso(order: Order): string | undefined {
  return order.timestamps?.placed || order.createdAt;
}

export function getOrderEndIso(order: Order): string | undefined {
  return order.timestamps?.completed || order.timestamps?.cancelled || order.updatedAt;
}

export function getOrderDurationMs(order: Order): number | null {
  const start = getOrderStartIso(order);
  const end = getOrderEndIso(order);
  if (!start || !end) return null;
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    return null;
  }
  return endMs - startMs;
}

export function capitalizeWord(value: string): string {
  if (!value) return '';
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function formatDrinkLabel(drinkType?: string): string {
  if (!drinkType) return 'Coffee';
  if (drinkType === 'latte') return 'Caffè Latte';
  return capitalizeWord(drinkType);
}

export function shortId(id?: string, chars = 8): string {
  if (!id) return '—';
  if (id.length <= chars) return id;
  return id.slice(0, chars);
}

export const STATUS_META: Record<
  OrderStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  PENDING: {
    label: 'Placed',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-200',
    dotClass: 'bg-amber-500',
  },
  QUEUED: {
    label: 'Queued',
    badgeClass: 'bg-[#F5EDE4] text-[#6F4E37] border-[#D4A574]/60',
    dotClass: 'bg-[#D4A574]',
  },
  ACCEPTED: {
    label: 'Preparing',
    badgeClass: 'bg-sky-100 text-sky-900 border-sky-200',
    dotClass: 'bg-sky-500',
  },
  COMPLETED: {
    label: 'Ready',
    badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  CANCELLED: {
    label: 'Cancelled',
    badgeClass: 'bg-rose-100 text-rose-900 border-rose-200',
    dotClass: 'bg-rose-500',
  },
};
