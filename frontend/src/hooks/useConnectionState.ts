import { useEffect, useState } from 'react';
import { realtimeClient } from '../services/websocket';
import type { ConnectionState } from '../types';

export function useConnectionState(): ConnectionState {
  const [state, setState] = useState<ConnectionState>(() =>
    realtimeClient.getState(),
  );

  useEffect(() => {
    return realtimeClient.onStateChange(setState);
  }, []);

  return state;
}
