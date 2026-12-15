import type { ConnectionState, RealtimeEvent } from '../types';
import { WS_URL } from '../utils/constants';

export type EventCallback = (event: RealtimeEvent, channel: string) => void;
export type ConnectionListener = (state: ConnectionState) => void;

interface SubscriptionEntry {
  id: string;
  channel: string;
  callback: EventCallback;
  confirmed: boolean;
}

interface ServerEnvelope {
  type?: string;
  id?: string;
  event?: string;
}

const HEARTBEAT_INTERVAL_MS = 30_000;
const INITIAL_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 30_000;

export class RealtimeWebSocketClient {
  private readonly url: string;
  private socket: WebSocket | null = null;
  private state: ConnectionState = 'disconnected';
  private ackReceived = false;
  private manualClose = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private subCounter = 0;

  private readonly subscriptions = new Map<string, SubscriptionEntry>();
  private readonly stateListeners = new Set<ConnectionListener>();

  constructor(url: string = WS_URL) {
    this.url = url;
  }

  getState(): ConnectionState {
    return this.state;
  }

  onStateChange(listener: ConnectionListener): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  connect(): void {
    if (
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN ||
        this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.manualClose = false;
    this.clearReconnectTimer();
    this.setState(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

    const ws = new WebSocket(this.url);
    this.socket = ws;

    ws.onopen = () => {
      this.ackReceived = false;
      this.sendRaw({ type: 'connection_init' });
    };

    ws.onmessage = (messageEvent: MessageEvent<string>) => {
      this.handleMessage(messageEvent.data);
    };

    ws.onerror = () => {
      // onclose handles reconnect backoff cleanly
    };

    ws.onclose = () => {
      this.stopHeartbeat();
      this.ackReceived = false;
      this.socket = null;
      for (const entry of this.subscriptions.values()) {
        entry.confirmed = false;
      }

      if (this.manualClose) {
        this.setState('disconnected');
        return;
      }

      this.scheduleReconnect();
    };
  }

  disconnect(): void {
    this.manualClose = true;
    this.clearReconnectTimer();
    this.stopHeartbeat();
    this.reconnectAttempt = 0;
    this.ackReceived = false;
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
    this.setState('disconnected');
  }

  subscribe(channel: string, callback: EventCallback): () => void {
    const id = `sub-${++this.subCounter}`;
    const entry: SubscriptionEntry = {
      id,
      channel,
      callback,
      confirmed: false,
    };
    this.subscriptions.set(id, entry);

    if (this.isReady()) {
      this.sendSubscribe(entry);
    } else if (this.state === 'disconnected') {
      this.connect();
    }

    return () => {
      const existing = this.subscriptions.get(id);
      if (!existing) return;
      this.subscriptions.delete(id);
      if (this.isReady()) {
        this.sendRaw({ type: 'unsubscribe', id });
      }
    };
  }

  private isReady(): boolean {
    return (
      this.socket !== null &&
      this.socket.readyState === WebSocket.OPEN &&
      this.ackReceived
    );
  }

  private setState(next: ConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    for (const listener of this.stateListeners) {
      listener(next);
    }
  }

  private handleMessage(rawData: string): void {
    let envelope: ServerEnvelope;
    try {
      envelope = JSON.parse(rawData) as ServerEnvelope;
    } catch {
      return;
    }

    switch (envelope.type) {
      case 'connection_ack': {
        this.ackReceived = true;
        this.reconnectAttempt = 0;
        this.setState('connected');
        this.startHeartbeat();
        this.resubscribeAll();
        break;
      }
      case 'ka': {
        // Ignore keep-alive frames
        break;
      }
      case 'subscribe_success': {
        if (envelope.id) {
          const entry = this.subscriptions.get(envelope.id);
          if (entry) {
            entry.confirmed = true;
          }
        }
        break;
      }
      case 'data': {
        if (!envelope.id || typeof envelope.event !== 'string') break;
        const entry = this.subscriptions.get(envelope.id);
        if (!entry) break;
        try {
          const parsedEvent = JSON.parse(envelope.event) as RealtimeEvent;
          entry.callback(parsedEvent, entry.channel);
        } catch {
          // Ignore malformed event payload
        }
        break;
      }
      default:
        break;
    }
  }

  private resubscribeAll(): void {
    for (const entry of this.subscriptions.values()) {
      this.sendSubscribe(entry);
    }
  }

  private sendSubscribe(entry: SubscriptionEntry): void {
    this.sendRaw({
      type: 'subscribe',
      id: entry.id,
      channel: entry.channel,
    });
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      if (this.isReady()) {
        this.sendRaw({ type: 'ping' });
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const expDelay = Math.min(
      INITIAL_RECONNECT_DELAY_MS * Math.pow(2, this.reconnectAttempt),
      MAX_RECONNECT_DELAY_MS,
    );
    const jitter = Math.floor(Math.random() * 400);
    this.reconnectAttempt += 1;
    this.setState('reconnecting');

    this.reconnectTimer = window.setTimeout(() => {
      this.connect();
    }, expDelay + jitter);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private sendRaw(payload: Record<string, unknown>): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(payload));
    }
  }
}

export const realtimeClient = new RealtimeWebSocketClient();
