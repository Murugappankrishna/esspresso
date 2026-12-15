import type {
  BrowserInfo,
  CollectedBugContext,
  JsCrashEntry,
  NetworkCallEntry,
  TelemetrySnapshot,
} from './types';

const MAX_CONSOLE_LOGS = 500;
const MAX_NETWORK_CALLS = 200;
const MAX_JS_ERRORS = 100;

type TelemetryListener = (snapshot: TelemetrySnapshot) => void;

function pushBounded<T>(buffer: T[], item: T, max: number): void {
  buffer.push(item);
  if (buffer.length > max) {
    buffer.splice(0, buffer.length - max);
  }
}

function safeFormatArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) {
    return arg.stack ? `${arg.name}: ${arg.message}\n${arg.stack}` : `${arg.name}: ${arg.message}`;
  }
  if (arg === null) return 'null';
  if (arg === undefined) return 'undefined';
  if (typeof arg === 'number' || typeof arg === 'boolean' || typeof arg === 'bigint') {
    return String(arg);
  }
  try {
    const seen = new WeakSet<object>();
    return JSON.stringify(arg, (_key, value: unknown) => {
      if (typeof value === 'object' && value !== null) {
        if (seen.has(value)) return '[Circular]';
        seen.add(value);
      }
      return value;
    });
  } catch {
    return Object.prototype.toString.call(arg);
  }
}

function safeLocalStorageGet(key: string): string | undefined {
  try {
    const val = window.localStorage.getItem(key);
    return val && val.trim().length > 0 ? val : undefined;
  } catch {
    return undefined;
  }
}

function extractRequestMeta(
  input: RequestInfo | URL,
  init?: RequestInit,
): { method: string; url: string } {
  let url = '';
  let method = 'GET';

  if (typeof input === 'string') {
    url = input;
  } else if (input instanceof URL) {
    url = input.toString();
  } else {
    url = input.url;
    method = input.method || 'GET';
  }

  if (init?.method) {
    method = init.method;
  }

  return { method: method.toUpperCase(), url };
}

class QaTelemetryCollector {
  private initialized = false;
  private notifyScheduled = false;

  private jsErrors: JsCrashEntry[] = [];
  private consoleLogs: string[] = [];
  private networkCalls: NetworkCallEntry[] = [];
  private listeners = new Set<TelemetryListener>();

  private originalLog: (...args: unknown[]) => void = console.log.bind(console);
  private originalInfo: (...args: unknown[]) => void = console.info.bind(console);
  private originalWarn: (...args: unknown[]) => void = console.warn.bind(console);
  private originalError: (...args: unknown[]) => void = console.error.bind(console);
  private originalGroup: (...args: unknown[]) => void = (
    console.group ? console.group.bind(console) : console.log.bind(console)
  );
  private originalGroupEnd: () => void = (
    console.groupEnd ? console.groupEnd.bind(console) : () => {}
  );
  private originalFetch: typeof window.fetch | null = null;

  init(): void {
    if (this.initialized || typeof window === 'undefined') {
      return;
    }
    this.initialized = true;

    this.originalLog = console.log.bind(console);
    this.originalInfo = console.info.bind(console);
    this.originalWarn = console.warn.bind(console);
    this.originalError = console.error.bind(console);
    this.originalGroup = console.group
      ? console.group.bind(console)
      : this.originalLog;
    this.originalGroupEnd = console.groupEnd
      ? console.groupEnd.bind(console)
      : () => {};

    this.wrapConsole();
    this.attachErrorHandlers();
    this.wrapFetch();
  }

  private wrapConsole(): void {
    const capture = (
      level: 'LOG' | 'INFO' | 'WARN' | 'ERROR',
      orig: (...args: unknown[]) => void,
    ) => {
      return (...args: unknown[]) => {
        const line = `[${new Date().toISOString()}] [${level}] ${args
          .map(safeFormatArg)
          .join(' ')}`;
        pushBounded(this.consoleLogs, line, MAX_CONSOLE_LOGS);
        this.scheduleNotify();
        orig(...args);
      };
    };

    console.log = capture('LOG', this.originalLog);
    console.info = capture('INFO', this.originalInfo);
    console.warn = capture('WARN', this.originalWarn);
    console.error = capture('ERROR', this.originalError);
  }

  private attachErrorHandlers(): void {
    const prevOnError = window.onerror;
    window.onerror = (message, source, lineno, colno, error) => {
      const msgText =
        typeof message === 'string' ? message : safeFormatArg(message);
      const entry: JsCrashEntry = {
        timestamp: new Date().toISOString(),
        type: 'error',
        message: error?.message || msgText,
        source: source || undefined,
        lineno: typeof lineno === 'number' ? lineno : undefined,
        colno: typeof colno === 'number' ? colno : undefined,
        stack: error?.stack || undefined,
      };
      pushBounded(this.jsErrors, entry, MAX_JS_ERRORS);
      pushBounded(
        this.consoleLogs,
        `[${entry.timestamp}] [ERROR] Uncaught ${entry.message}${
          entry.source ? ` (${entry.source}:${entry.lineno ?? 0}:${entry.colno ?? 0})` : ''
        }`,
        MAX_CONSOLE_LOGS,
      );
      this.scheduleNotify();

      if (typeof prevOnError === 'function') {
        return prevOnError.call(window, message, source, lineno, colno, error);
      }
      return false;
    };

    const prevOnRejection = window.onunhandledrejection;
    window.onunhandledrejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg =
        reason instanceof Error
          ? `${reason.name}: ${reason.message}`
          : safeFormatArg(reason);
      const entry: JsCrashEntry = {
        timestamp: new Date().toISOString(),
        type: 'unhandledrejection',
        message: msg,
        stack: reason instanceof Error ? reason.stack : undefined,
      };
      pushBounded(this.jsErrors, entry, MAX_JS_ERRORS);
      pushBounded(
        this.consoleLogs,
        `[${entry.timestamp}] [ERROR] UnhandledRejection: ${entry.message}`,
        MAX_CONSOLE_LOGS,
      );
      this.scheduleNotify();

      if (typeof prevOnRejection === 'function') {
        prevOnRejection.call(window, event);
      }
    };
  }

  private wrapFetch(): void {
    if (typeof window.fetch !== 'function') return;
    this.originalFetch = window.fetch.bind(window);
    const origFetch = this.originalFetch;

    window.fetch = async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      const { method, url } = extractRequestMeta(input, init);
      const start = performance.now();
      const timestamp = new Date().toISOString();

      try {
        const response = await origFetch(input, init);
        const durationMs = Math.max(0, Math.round(performance.now() - start));
        const cacheControl = response.headers.get('cache-control') || undefined;
        pushBounded(
          this.networkCalls,
          {
            timestamp,
            method,
            url,
            status: response.status,
            durationMs,
            ok: response.ok,
            cacheControl,
          },
          MAX_NETWORK_CALLS,
        );
        this.scheduleNotify();
        return response;
      } catch (err) {
        const durationMs = Math.max(0, Math.round(performance.now() - start));
        const errorMsg = err instanceof Error ? err.message : safeFormatArg(err);
        pushBounded(
          this.networkCalls,
          {
            timestamp,
            method,
            url,
            status: 0,
            durationMs,
            ok: false,
            error: errorMsg,
          },
          MAX_NETWORK_CALLS,
        );
        this.scheduleNotify();
        throw err;
      }
    };
  }

  private collectBrowserInfo(): BrowserInfo {
    if (typeof window === 'undefined') {
      return {
        userAgent: 'unknown',
        platform: 'unknown',
        language: 'en',
        viewport: '0x0',
        devicePixelRatio: 1,
        timezone: 'UTC',
        online: true,
        pageUrl: '',
        route: '/',
      };
    }

    let timezone = 'UTC';
    try {
      timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      timezone = 'UTC';
    }

    return {
      userAgent: navigator.userAgent,
      platform: navigator.platform || 'unknown',
      language: navigator.language || 'en',
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      devicePixelRatio: window.devicePixelRatio || 1,
      timezone,
      online: navigator.onLine,
      pageUrl: window.location.href,
      route: `${window.location.pathname}${window.location.search}`,
      attendeeId: safeLocalStorageGet('esspresso_attendee_id'),
      baristaId: safeLocalStorageGet('esspresso_barista_id'),
    };
  }

  getSnapshot(): TelemetrySnapshot {
    return {
      jsErrors: [...this.jsErrors],
      consoleLogs: [...this.consoleLogs],
      networkCalls: [...this.networkCalls],
      browserInfo: this.collectBrowserInfo(),
    };
  }

  logBundleToConsole(bundle: CollectedBugContext): void {
    this.originalGroup(`[context_collector] QA Bug Context Bundle (${bundle.id})`);
    this.originalLog('Summary:', {
      id: bundle.id,
      collectedAt: bundle.collectedAt,
      severity: bundle.bugReport.severity,
      title: bundle.bugReport.title,
      orderId: bundle.bugReport.orderId || null,
      llmUsed: bundle.llmUsed,
      consoleStats: bundle.consoleLogs.stats,
      networkStats: bundle.networkCalls.stats,
      jsErrors: bundle.crashData.jsErrors.length,
      screenshots: bundle.screenshots.length,
    });
    this.originalLog('Bundle:', bundle);
    this.originalGroupEnd();
  }

  subscribe(listener: TelemetryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  clear(): void {
    this.jsErrors = [];
    this.consoleLogs = [];
    this.networkCalls = [];
    this.notifyNow();
  }

  private scheduleNotify(): void {
    if (this.notifyScheduled || this.listeners.size === 0) return;
    this.notifyScheduled = true;
    queueMicrotask(() => {
      this.notifyScheduled = false;
      this.notifyNow();
    });
  }

  private notifyNow(): void {
    if (this.listeners.size === 0) return;
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}

export const qaTelemetry = new QaTelemetryCollector();
