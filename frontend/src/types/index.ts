export type DrinkType = 'latte' | 'cappuccino' | 'espresso' | 'americano';

export type DrinkSize = 'small' | 'medium' | 'large';

export type OrderStatus =
  | 'PENDING'
  | 'QUEUED'
  | 'ACCEPTED'
  | 'COMPLETED'
  | 'CANCELLED';

export type OrderPhase =
  | 'INITIALIZING'
  | 'WAITING_ACCEPTANCE'
  | 'WAITING_COMPLETION'
  | 'COMPLETED'
  | 'CANCELLED';

export type CancelledBy = 'attendee' | 'barista' | 'system';

export interface OrderDetails {
  drinkType: DrinkType | string;
  size: DrinkSize | string;
  customizations?: string[];
}

export interface OrderTimestamps {
  placed?: string;
  queued?: string;
  accepted?: string;
  completed?: string;
  cancelled?: string;
}

export interface CallbackIds {
  acceptance?: string;
  completion?: string;
}

export interface Order {
  orderId: string;
  attendeeId: string;
  eventId: string;
  status: OrderStatus;
  orderDetails: OrderDetails;
  executionArn?: string;
  currentPhase?: OrderPhase;
  callbackIds?: CallbackIds;
  activeCallbackId?: string;
  timestamps?: OrderTimestamps;
  cancellationReason?: string;
  cancelledBy?: string;
  baristaId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EventConfig {
  eventId: string;
  eventName: string;
  storeOpen: boolean;
  openingTime?: string;
  closingTime?: string;
  maxOrdersPerAttendee: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface PlaceOrderPayload {
  attendeeId: string;
  eventId: string;
  orderDetails: {
    drinkType: DrinkType;
    size: DrinkSize;
    customizations?: string[];
  };
}

export interface PlaceOrderResponse {
  orderId: string;
  status: 'PENDING' | OrderStatus;
  message: string;
}

export interface GetOrdersResponse {
  orders: Order[];
  count: number;
}

export interface OrderCountResponse {
  count: number;
}

export interface ActionResponse {
  success: boolean;
  message: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  requestId?: string;
  timestamp?: string;
}

export interface ExecutionHistoryEvent {
  EventId: number;
  EventType: string;
  SubType?: string;
  Name?: string;
  EventTimestamp: string;
  [detailsKey: string]: unknown;
}

export interface ExecutionHistoryResponse {
  executionArn: string;
  history: {
    Events: ExecutionHistoryEvent[];
  };
}

export type OrderEventType =
  | 'ORDER_PLACED'
  | 'ORDER_QUEUED'
  | 'ORDER_ACCEPTED'
  | 'ORDER_COMPLETED'
  | 'ORDER_CANCELLED';

export interface OrderEvent {
  type: OrderEventType;
  orderId: string;
  timestamp: string;
  data: {
    attendeeId?: string;
    eventId?: string;
    orderDetails?: OrderDetails;
    baristaId?: string;
    reason?: string;
    cancelledBy?: string;
  };
}

export interface StoreEvent {
  type: 'STORE_STATUS_CHANGED';
  eventId: string;
  timestamp: string;
  data: {
    storeOpen: boolean;
  };
}

export type RealtimeEvent = OrderEvent | StoreEvent;

export type ConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting';
