import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  ListTree,
  Loader2,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import type {
  ExecutionHistoryEvent,
  ExecutionHistoryResponse,
} from '../types';
import { formatTime, shortId } from '../utils/format';

interface ExecutionHistoryModalProps {
  orderId: string | null;
  onClose: () => void;
}

const KNOWN_DETAIL_KEYS = [
  'ExecutionStartedDetails',
  'ExecutionSucceededDetails',
  'StepSucceededDetails',
  'StepFailedDetails',
  'CallbackStartedDetails',
  'CallbackSucceededDetails',
  'CallbackFailedDetails',
  'ContextStartedDetails',
  'ContextSucceededDetails',
] as const;

function getEventDotColor(eventType: string): string {
  if (eventType.includes('Failed')) return 'bg-rose-500 ring-rose-100';
  if (eventType.includes('Succeeded')) return 'bg-emerald-500 ring-emerald-100';
  if (eventType.includes('CallbackStarted'))
    return 'bg-amber-500 ring-amber-100';
  if (eventType.includes('Context')) return 'bg-sky-500 ring-sky-100';
  if (eventType.includes('ExecutionStarted'))
    return 'bg-[#4A2C2A] ring-[#EBDDCB]';
  return 'bg-[#D4A574] ring-[#F5EDE4]';
}

function getEventBadgeColor(eventType: string): string {
  if (eventType.includes('Failed'))
    return 'bg-rose-50 text-rose-800 border-rose-200';
  if (eventType.includes('Succeeded'))
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (eventType.includes('Callback'))
    return 'bg-amber-50 text-amber-900 border-amber-200';
  if (eventType.includes('Context'))
    return 'bg-sky-50 text-sky-900 border-sky-200';
  return 'bg-[#F5EDE4] text-[#4A2C2A] border-[#D4A574]/50';
}

function extractEventDetails(
  evt: ExecutionHistoryEvent,
): Array<{ key: string; value: unknown }> {
  const results: Array<{ key: string; value: unknown }> = [];
  const seen = new Set<string>();

  for (const key of KNOWN_DETAIL_KEYS) {
    if (evt[key] !== undefined && evt[key] !== null) {
      results.push({ key, value: evt[key] });
      seen.add(key);
    }
  }

  for (const [key, value] of Object.entries(evt)) {
    if (!seen.has(key) && key.endsWith('Details') && value !== undefined) {
      results.push({ key, value });
    }
  }

  return results;
}

export function ExecutionHistoryModal({
  orderId,
  onClose,
}: ExecutionHistoryModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ExecutionHistoryResponse | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    setShowRawJson(false);

    api
      .getExecutionHistory(orderId)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to load execution history',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [orderId]);

  useEffect(() => {
    if (!orderId) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [orderId, onClose]);

  if (!orderId) return null;

  const events = data?.history?.Events ?? [];

  const handleCopyJson = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be unavailable
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#2C1810]/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Durable execution history"
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#D4A574]/50 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EBDDCB] bg-[#4A2C2A] px-5 py-4 text-white">
          <div className="min-w-0">
            <h3
              className="text-lg font-bold"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Execution History
            </h3>
            <p className="mt-0.5 truncate font-mono text-xs text-[#E8C9A6]">
              Order #{shortId(orderId, 16)}
              {data?.executionArn ? ` • ${data.executionArn}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {data && (
              <>
                <button
                  type="button"
                  onClick={() => setShowRawJson((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-[#341D1B] px-3 py-1.5 text-xs font-semibold text-[#F5EDE4] transition hover:bg-[#6F4E37]"
                >
                  {showRawJson ? (
                    <>
                      <ListTree className="h-3.5 w-3.5 text-[#D4A574]" />
                      Timeline View
                    </>
                  ) : (
                    <>
                      <Code2 className="h-3.5 w-3.5 text-[#D4A574]" />
                      Show Raw JSON
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleCopyJson}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-[#341D1B] px-2.5 py-1.5 text-xs font-medium text-[#F5EDE4] transition hover:bg-[#6F4E37]"
                  title="Copy JSON"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[#E8C9A6] transition hover:bg-white/10 hover:text-white"
              aria-label="Close modal"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto bg-[#F5EDE4]/35 p-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-14 text-[#6F4E37]">
              <Loader2 className="h-7 w-7 animate-spin text-[#4A2C2A]" />
              <p className="mt-2 text-sm font-medium">
                Loading durable execution events...
              </p>
            </div>
          ) : error ? (
            <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
              <div>
                <p className="font-semibold">Unable to load history</p>
                <p className="mt-0.5 text-xs text-rose-700">{error}</p>
              </div>
            </div>
          ) : showRawJson ? (
            <pre className="overflow-x-auto rounded-xl border border-[#D4A574]/40 bg-[#2C1810] p-4 font-mono text-xs leading-relaxed text-[#F5EDE4]">
              {JSON.stringify(data, null, 2)}
            </pre>
          ) : events.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D4A574] bg-white p-8 text-center text-sm text-[#6F4E37]">
              No execution events recorded for this order.
            </div>
          ) : (
            <div className="relative space-y-4 pl-6">
              <div className="absolute bottom-3 left-[11px] top-3 w-0.5 bg-[#D4A574]/50" />
              {events.map((evt) => {
                const detailBlocks = extractEventDetails(evt);
                return (
                  <div
                    key={`${evt.EventId}-${evt.EventType}`}
                    className="relative rounded-xl border border-[#EBDDCB] bg-white p-4 shadow-xs"
                  >
                    <span
                      className={`absolute -left-[19px] top-5 h-3.5 w-3.5 rounded-full ring-4 ${getEventDotColor(
                        evt.EventType,
                      )}`}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#6F4E37]">
                          #{evt.EventId}
                        </span>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getEventBadgeColor(
                            evt.EventType,
                          )}`}
                        >
                          {evt.EventType}
                        </span>
                        {evt.Name && (
                          <span className="rounded-md bg-[#F5EDE4] px-2 py-0.5 font-mono text-xs font-medium text-[#4A2C2A]">
                            {evt.Name}
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-xs text-[#6F4E37]">
                        {formatTime(evt.EventTimestamp)}
                      </span>
                    </div>

                    {detailBlocks.length > 0 && (
                      <div className="mt-3 space-y-2">
                        {detailBlocks.map((block) => (
                          <div
                            key={block.key}
                            className="rounded-lg border border-[#EBDDCB] bg-[#F5EDE4]/45 p-2.5"
                          >
                            <p className="mb-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#6F4E37]">
                              {block.key}
                            </p>
                            <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-[#2C1810]">
                              {JSON.stringify(block.value, null, 2)}
                            </pre>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
