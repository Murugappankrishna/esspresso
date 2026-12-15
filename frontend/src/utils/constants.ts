import type { DrinkSize, DrinkType } from '../types';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:8080'
).replace(/\/+$/, '');

export function resolveWsUrl(): string {
  const configured = import.meta.env.VITE_WS_URL;
  if (configured && configured.trim().length > 0) {
    return configured.trim();
  }
  try {
    const url = new URL(API_BASE_URL);
    const protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${url.host}/ws/events`;
  } catch {
    return 'ws://localhost:8080/ws/events';
  }
}

export const WS_URL = resolveWsUrl();

export const DEFAULT_EVENT_ID = import.meta.env.VITE_EVENT_ID || 'coffee-shop';

export interface DrinkOption {
  id: DrinkType;
  name: string;
  tagline: string;
  notes: string;
}

export const DRINK_OPTIONS: DrinkOption[] = [
  {
    id: 'latte',
    name: 'Caffè Latte',
    tagline: 'Velvety steamed milk & espresso',
    notes: 'Silky microfoam, balanced & smooth',
  },
  {
    id: 'cappuccino',
    name: 'Cappuccino',
    tagline: 'Equal parts espresso, milk & foam',
    notes: 'Rich crema with thick airy crown',
  },
  {
    id: 'espresso',
    name: 'Espresso',
    tagline: 'Pure double-shot extraction',
    notes: 'Bold caramel sweetness & dark cacao',
  },
  {
    id: 'americano',
    name: 'Americano',
    tagline: 'Espresso lengthened with hot water',
    notes: 'Crisp, aromatic & clean finish',
  },
];

export interface SizeOption {
  id: DrinkSize;
  label: string;
  ounces: string;
}

export const SIZE_OPTIONS: SizeOption[] = [
  { id: 'small', label: 'Small', ounces: '8 oz' },
  { id: 'medium', label: 'Medium', ounces: '12 oz' },
  { id: 'large', label: 'Large', ounces: '16 oz' },
];

export const CUSTOMIZATION_OPTIONS: string[] = [
  'extra shot',
  'oat milk',
  'almond milk',
  'soy milk',
  'sugar free',
  'extra foam',
  'whipped cream',
  'caramel drizzle',
];

export const MAX_CUSTOMIZATIONS = 5;

export const CHANNELS = {
  store: (eventId: string) => `/coffee-ordering/store/${eventId}`,
  order: (orderId: string) => `/coffee-ordering/orders/${orderId}`,
  baristaQueue: '/coffee-ordering/barista/queue',
} as const;
