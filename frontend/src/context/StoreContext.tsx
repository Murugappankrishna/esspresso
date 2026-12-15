import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api } from '../services/api';
import { realtimeClient } from '../services/websocket';
import type { EventConfig, StoreEvent } from '../types';
import { CHANNELS, DEFAULT_EVENT_ID } from '../utils/constants';
import { useToast } from './ToastContext';

interface StoreContextValue {
  eventId: string;
  config: EventConfig | null;
  loadingConfig: boolean;
  configError: string | null;
  refreshConfig: () => Promise<void>;
  setStoreOpenLocal: (open: boolean) => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const eventId = DEFAULT_EVENT_ID;
  const { showToast } = useToast();
  const [config, setConfig] = useState<EventConfig | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [configError, setConfigError] = useState<string | null>(null);

  const refreshConfig = useCallback(async () => {
    try {
      setConfigError(null);
      const data = await api.getConfig(eventId);
      setConfig(data);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to load store configuration';
      setConfigError(msg);
    } finally {
      setLoadingConfig(false);
    }
  }, [eventId]);

  const setStoreOpenLocal = useCallback((open: boolean) => {
    setConfig((prev) => (prev ? { ...prev, storeOpen: open } : prev));
  }, []);

  useEffect(() => {
    void refreshConfig();
  }, [refreshConfig]);

  useEffect(() => {
    realtimeClient.connect();
    const unsubscribe = realtimeClient.subscribe(
      CHANNELS.store(eventId),
      (event) => {
        if (event.type === 'STORE_STATUS_CHANGED') {
          const storeEvent = event as StoreEvent;
          const isOpen = Boolean(storeEvent.data?.storeOpen);
          setConfig((prev) =>
            prev
              ? { ...prev, storeOpen: isOpen, updatedAt: storeEvent.timestamp }
              : prev,
          );
          showToast(
            isOpen ? 'Coffee Bar is Now Open' : 'Coffee Bar is Now Closed',
            isOpen
              ? 'Orders are open — pick your favorite roast!'
              : 'New orders are paused until the bar reopens.',
            isOpen ? 'success' : 'warning',
          );
        }
      },
    );

    return () => {
      unsubscribe();
    };
  }, [eventId, showToast]);

  const value = useMemo(
    () => ({
      eventId,
      config,
      loadingConfig,
      configError,
      refreshConfig,
      setStoreOpenLocal,
    }),
    [eventId, config, loadingConfig, configError, refreshConfig, setStoreOpenLocal],
  );

  return (
    <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
  );
}

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error('useStore must be used within a StoreProvider');
  }
  return ctx;
}
