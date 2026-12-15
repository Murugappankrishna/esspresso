import type {
  ActionResponse,
  ApiErrorBody,
  CancelledBy,
  EventConfig,
  ExecutionHistoryResponse,
  GetOrdersResponse,
  Order,
  OrderCountResponse,
  PlaceOrderPayload,
  PlaceOrderResponse,
} from '../types';
import { API_BASE_URL } from '../utils/constants';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  requestId?: string;

  constructor(
    message: string,
    status: number,
    code = 'API_ERROR',
    details?: unknown,
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${API_BASE_URL}${path}`;
  const response = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const errPayload = parsed as Partial<ApiErrorBody> | null;
    const message =
      errPayload?.error?.message ||
      `Request failed with status ${response.status}`;
    const code = errPayload?.error?.code || `HTTP_${response.status}`;
    throw new ApiError(
      message,
      response.status,
      code,
      errPayload?.error?.details,
      errPayload?.requestId,
    );
  }

  return parsed as T;
}

export const api = {
  getConfig(eventId: string): Promise<EventConfig> {
    return request<EventConfig>(`/config/${encodeURIComponent(eventId)}`);
  },

  updateStoreStatus(
    eventId: string,
    storeOpen: boolean,
  ): Promise<ActionResponse> {
    return request<ActionResponse>('/store/status', {
      method: 'POST',
      body: JSON.stringify({ eventId, storeOpen }),
    });
  },

  placeOrder(payload: PlaceOrderPayload): Promise<PlaceOrderResponse> {
    return request<PlaceOrderResponse>('/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getOrders(params?: {
    eventId?: string;
    status?: string;
    limit?: number;
  }): Promise<GetOrdersResponse> {
    const search = new URLSearchParams();
    if (params?.eventId) search.set('eventId', params.eventId);
    if (params?.status) search.set('status', params.status);
    if (params?.limit !== undefined) search.set('limit', String(params.limit));
    const qs = search.toString();
    return request<GetOrdersResponse>(`/orders${qs ? `?${qs}` : ''}`);
  },

  getOrder(orderId: string): Promise<Order> {
    return request<Order>(`/orders/${encodeURIComponent(orderId)}`);
  },

  getOrderCount(
    attendeeId: string,
    eventId: string,
  ): Promise<OrderCountResponse> {
    const search = new URLSearchParams({ attendeeId, eventId });
    return request<OrderCountResponse>(`/orders/count?${search.toString()}`);
  },

  cancelOrder(
    orderId: string,
    reason: string,
    cancelledBy: CancelledBy,
  ): Promise<ActionResponse> {
    return request<ActionResponse>(
      `/orders/${encodeURIComponent(orderId)}/cancel`,
      {
        method: 'POST',
        body: JSON.stringify({ reason, cancelledBy }),
      },
    );
  },

  acceptOrder(orderId: string, baristaId: string): Promise<ActionResponse> {
    return request<ActionResponse>(
      `/barista/accept/${encodeURIComponent(orderId)}`,
      {
        method: 'POST',
        body: JSON.stringify({ baristaId }),
      },
    );
  },

  completeOrder(orderId: string, baristaId: string): Promise<ActionResponse> {
    return request<ActionResponse>(
      `/barista/complete/${encodeURIComponent(orderId)}`,
      {
        method: 'POST',
        body: JSON.stringify({ baristaId }),
      },
    );
  },

  getExecutionHistory(orderId: string): Promise<ExecutionHistoryResponse> {
    const search = new URLSearchParams({ orderId });
    return request<ExecutionHistoryResponse>(
      `/execution/history?${search.toString()}`,
    );
  },
};
