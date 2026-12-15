import { useEffect, useState } from 'react';
import { Bug, Coffee, ChefHat, UserRound } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { qaTelemetry } from '@debug-agent';
import type { TelemetrySnapshot } from '@debug-agent';
import { useStore } from '../context/StoreContext';
import { useConnectionState } from '../hooks/useConnectionState';
import type { ConnectionState } from '../types';

const CONNECTION_META: Record<
  ConnectionState,
  { label: string; dotClass: string }
> = {
  connected: {
    label: 'Live',
    dotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]',
  },
  connecting: {
    label: 'Connecting',
    dotClass: 'bg-amber-400 animate-pulse',
  },
  reconnecting: {
    label: 'Reconnecting',
    dotClass: 'bg-amber-400 animate-pulse',
  },
  disconnected: {
    label: 'Offline',
    dotClass: 'bg-rose-400',
  },
};

interface HeaderProps {
  onOpenQaPanel?: () => void;
}

function countTelemetryIssues(snap: TelemetrySnapshot): number {
  const failedCalls = snap.networkCalls.filter(
    (c) => !c.ok || c.status >= 400 || Boolean(c.error),
  ).length;
  return snap.jsErrors.length + failedCalls;
}

export function Header({ onOpenQaPanel }: HeaderProps) {
  const { config, eventId } = useStore();
  const connectionState = useConnectionState();
  const conn = CONNECTION_META[connectionState];
  const [issueCount, setIssueCount] = useState(() =>
    countTelemetryIssues(qaTelemetry.getSnapshot()),
  );

  useEffect(() => {
    setIssueCount(countTelemetryIssues(qaTelemetry.getSnapshot()));
    return qaTelemetry.subscribe((snap) =>
      setIssueCount(countTelemetryIssues(snap)),
    );
  }, []);

  return (
    <header className="sticky top-0 z-40 border-b border-[#6F4E37]/30 bg-[#4A2C2A] text-[#F5EDE4] shadow-md shadow-[#2C1810]/15">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#6F4E37] text-[#D4A574] ring-1 ring-[#D4A574]/30">
            <Coffee className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span
                className="text-lg font-bold tracking-tight text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Spring Esspresso
              </span>
              <span className="hidden rounded-full bg-[#6F4E37]/70 px-2 py-0.5 font-mono text-[11px] text-[#E8C9A6] sm:inline-block">
                {config?.eventName || eventId}
              </span>
            </div>
            <p className="text-xs text-[#E8C9A6]/80">
              Handcrafted coffee, real-time bar workflow
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          {/* Store Open/Closed Pill */}
          {config ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                config.storeOpen
                  ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                  : 'border-rose-400/35 bg-rose-500/15 text-rose-200'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  config.storeOpen ? 'bg-emerald-400' : 'bg-rose-400'
                }`}
              />
              {config.storeOpen ? 'Store Open' : 'Store Closed'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-xs text-[#E8C9A6]">
              Loading store...
            </span>
          )}

          {/* Live WebSocket Status Dot */}
          <span
            title={`WebSocket: ${conn.label}`}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#341D1B]/70 px-2.5 py-1 text-xs font-medium text-[#F5EDE4]"
          >
            <span className={`h-2 w-2 rounded-full ${conn.dotClass}`} />
            <span className="hidden sm:inline">{conn.label}</span>
          </span>

          {/* Subtle View Switcher */}
          <nav
            aria-label="View switcher"
            className="inline-flex items-center rounded-xl bg-[#341D1B] p-1 ring-1 ring-white/10"
          >
            <NavLink
              to="/attendee"
              className={({ isActive }) =>
                `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  isActive
                    ? 'bg-[#D4A574] text-[#2C1810] shadow-sm'
                    : 'text-[#E8C9A6] hover:text-white'
                }`
              }
            >
              <UserRound className="h-3.5 w-3.5" />
              Attendee
            </NavLink>
            <NavLink
              to="/barista"
              className={({ isActive }) =>
                `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  isActive
                    ? 'bg-[#D4A574] text-[#2C1810] shadow-sm'
                    : 'text-[#E8C9A6] hover:text-white'
                }`
              }
            >
              <ChefHat className="h-3.5 w-3.5" />
              Barista
            </NavLink>
          </nav>

          {onOpenQaPanel && (
            <button
              type="button"
              onClick={onOpenQaPanel}
              title="Open QA Context Collector"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#D4A574]/40 bg-[#6F4E37]/80 px-3 py-1.5 text-xs font-semibold text-[#F5EDE4] shadow-sm transition hover:bg-[#6F4E37] hover:text-white"
            >
              <Bug className="h-3.5 w-3.5 text-[#D4A574]" />
              <span>QA Bug</span>
              {issueCount > 0 && (
                <span className="inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                  {issueCount}
                </span>
              )}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
