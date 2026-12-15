import type {
  NetworkCallEntry,
  TrimmedLogsResult,
  TrimmedNetworkResult,
} from './types';

const DEFAULT_MAX_LINES = 120;
const DEFAULT_MAX_BYTES = 32768;

const textEncoder =
  typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function utf8ByteLength(str: string): number {
  if (!str) return 0;
  if (textEncoder) return textEncoder.encode(str).length;
  return unescape(encodeURIComponent(str)).length;
}

function redactSecrets(line: string): { line: string; count: number } {
  let count = 0;
  let result = line.replace(
    /(Authorization\s*:\s*Bearer\s+)([^\s"']+)/gi,
    (_m, prefix: string) => {
      count += 1;
      return `${prefix}[REDACTED]`;
    },
  );

  result = result.replace(
    /(\b(?:api_key|apiKey|password|passwd|secret|token)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,&;]+)/gi,
    (_m, prefix: string) => {
      count += 1;
      return `${prefix}[REDACTED]`;
    },
  );

  return { line: result, count };
}

function normalizeSignature(line: string): string {
  return line
    .replace(
      /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g,
      '<TS>',
    )
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      '<UUID>',
    )
    .replace(/\b0x[0-9a-f]+\b/gi, '<HEX>')
    .replace(/\b\d+\b/g, '<NUM>')
    .replace(/\s+/g, ' ')
    .trim();
}

function isVendorStackFrame(line: string): boolean {
  const looksLikeFrame =
    /^\s*(?:at\s+|@|\S+@https?:\/\/)/i.test(line) ||
    !/^\s*\[/.test(line);
  if (!looksLikeFrame) return false;
  return /(?:node_modules\/|webpack|vite\/deps|chunk-)/i.test(line);
}

function isStackLine(line: string): boolean {
  return /^\s*(?:at\s+|Caused by:|\.\.\.\s+\d+\s+more|@https?:\/\/)/i.test(
    line,
  );
}

function normalizeUrl(rawUrl: string): string {
  const withoutHash = rawUrl.split('#')[0];
  return withoutHash
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      '<UUID>',
    )
    .replace(/\/\d+(?=\/|\?|$)/g, '/<NUM>');
}

export function trimConsoleLogs(
  rawLines: string[],
  opts?: { keywords?: string[]; maxLines?: number; maxBytes?: number },
): TrimmedLogsResult {
  const maxLines = opts?.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_BYTES;
  const keywords = (opts?.keywords ?? [])
    .map((k) => k.trim().toLowerCase())
    .filter((k) => k.length > 0);

  const expandedLines = rawLines.flatMap((item) => item.split(/\r?\n/));
  const rawBytes = utf8ByteLength(expandedLines.join('\n'));

  let redactionsApplied = 0;
  const redactedLines = expandedLines.map((raw) => {
    const res = redactSecrets(raw);
    redactionsApplied += res.count;
    return res.line;
  });

  const isErrorArr: boolean[] = new Array(redactedLines.length).fill(false);
  const isWarnArr: boolean[] = new Array(redactedLines.length).fill(false);
  const isKeywordArr: boolean[] = new Array(redactedLines.length).fill(false);
  const isHardNoiseArr: boolean[] = new Array(redactedLines.length).fill(false);
  const isRoutineInfoArr: boolean[] = new Array(redactedLines.length).fill(false);
  const nearErrorArr: boolean[] = new Array(redactedLines.length).fill(false);

  for (let i = 0; i < redactedLines.length; i += 1) {
    const line = redactedLines[i];
    const lower = line.toLowerCase();

    const hasKeyword = keywords.some((kw) => lower.includes(kw));
    const isErr =
      /\[(ERROR|FATAL)\]/i.test(line) ||
      /\b(Uncaught|UnhandledRejection|TypeError|ReferenceError|SyntaxError|RangeError|Exception|Caused by:)\b/.test(
        line,
      ) ||
      /\bstatus[:=\s]+5\d{2}\b/i.test(line);
    const isWrn =
      !isErr &&
      (/\[(WARN|WARNING)\]/i.test(line) ||
        /\b(WARN|WARNING|deprecated|timed?\s*out)\b/i.test(line) ||
        /\bstatus[:=\s]+4\d{2}\b/i.test(line));

    const hardNoise =
      !isErr &&
      !isWrn &&
      !hasKeyword &&
      (/\[vite\]/i.test(line) ||
        /\bkeep-?alive\b/i.test(line) ||
        /\bheartbeat\b/i.test(line) ||
        /"type"\s*:\s*"ka"/i.test(line) ||
        /\[WS\].*\b(?:ka|ping|pong)\b/i.test(line) ||
        /\/actuator\/(?:health|prometheus)\b/i.test(line));

    const routineInfo = /\[(INFO|LOG|DEBUG|TRACE)\]/i.test(line);

    isErrorArr[i] = isErr;
    isWarnArr[i] = isWrn;
    isKeywordArr[i] = hasKeyword;
    isHardNoiseArr[i] = hardNoise;
    isRoutineInfoArr[i] = routineInfo;
  }

  for (let i = 0; i < redactedLines.length; i += 1) {
    if (!isErrorArr[i]) continue;
    const start = Math.max(0, i - 2);
    const end = Math.min(redactedLines.length - 1, i + 2);
    for (let j = start; j <= end; j += 1) {
      nearErrorArr[j] = true;
    }
    let k = i + 1;
    while (k < redactedLines.length && isStackLine(redactedLines[k])) {
      nearErrorArr[k] = true;
      k += 1;
    }
  }

  interface CandidateLine {
    level: string;
    line: string;
    priority: number;
    order: number;
  }

  const keptCandidates: CandidateLine[] = [];
  let noiseDropped = 0;
  let stackFramesFolded = 0;
  let vendorRunCount = 0;

  const flushVendorRun = (order: number) => {
    if (vendorRunCount > 0) {
      keptCandidates.push({
        level: 'context',
        line: `    ... [collapsed ${vendorRunCount} vendor frames]`,
        priority: 4,
        order,
      });
      stackFramesFolded += vendorRunCount;
      vendorRunCount = 0;
    }
  };

  for (let i = 0; i < redactedLines.length; i += 1) {
    const line = redactedLines[i];
    if (line.trim().length === 0) {
      flushVendorRun(i);
      noiseDropped += 1;
      continue;
    }

    if (isHardNoiseArr[i]) {
      flushVendorRun(i);
      noiseDropped += 1;
      continue;
    }

    const keep =
      isErrorArr[i] ||
      isWarnArr[i] ||
      isKeywordArr[i] ||
      nearErrorArr[i] ||
      !isRoutineInfoArr[i];

    if (!keep) {
      flushVendorRun(i);
      noiseDropped += 1;
      continue;
    }

    if (!isErrorArr[i] && isVendorStackFrame(line)) {
      vendorRunCount += 1;
      continue;
    }

    flushVendorRun(i);

    let level = 'context';
    let priority = 4;
    if (isErrorArr[i]) {
      level = 'error';
      priority = 1;
    } else if (isWarnArr[i]) {
      level = 'warn';
      priority = 2;
    } else if (isKeywordArr[i]) {
      level = 'keyword';
      priority = 3;
    }

    keptCandidates.push({
      level,
      line,
      priority,
      order: i,
    });
  }
  flushVendorRun(redactedLines.length);

  interface DedupEntry {
    level: string;
    occurrences: number;
    line: string;
    priority: number;
    signature: string;
    order: number;
  }

  const dedupMap = new Map<string, DedupEntry>();
  const dedupList: DedupEntry[] = [];
  let duplicatesCollapsed = 0;

  for (const item of keptCandidates) {
    const signature = normalizeSignature(item.line);
    const key = `${item.level}::${signature}`;
    const existing = dedupMap.get(key);
    if (existing) {
      existing.occurrences += 1;
      existing.priority = Math.min(existing.priority, item.priority);
      duplicatesCollapsed += 1;
    } else {
      const entry: DedupEntry = {
        level: item.level,
        occurrences: 1,
        line: item.line,
        priority: item.priority,
        signature,
        order: item.order,
      };
      dedupMap.set(key, entry);
      dedupList.push(entry);
    }
  }

  const topErrors = dedupList
    .filter((e) => e.level === 'error')
    .sort((a, b) => b.occurrences - a.occurrences || a.order - b.order)
    .slice(0, 10)
    .map((e) => ({
      signature: e.signature,
      occurrences: e.occurrences,
      sample: e.line,
    }));

  const prioritized = [...dedupList].sort(
    (a, b) => a.priority - b.priority || a.order - b.order,
  );

  const selected: DedupEntry[] = [];
  let runningBytes = 0;

  for (const entry of prioritized) {
    if (selected.length >= maxLines) break;
    const lineBytes = utf8ByteLength(entry.line) + (selected.length > 0 ? 1 : 0);
    if (runningBytes + lineBytes > maxBytes) {
      if (selected.length === 0) {
        selected.push(entry);
        runningBytes += lineBytes;
      }
      continue;
    }
    selected.push(entry);
    runningBytes += lineBytes;
  }

  selected.sort((a, b) => a.order - b.order);

  const entries = selected.map((e) => ({
    level: e.level,
    occurrences: e.occurrences,
    line: e.line,
    priority: e.priority,
  }));

  const trimmedBytes = utf8ByteLength(entries.map((e) => e.line).join('\n'));
  const reductionPercent =
    rawBytes > 0
      ? Math.max(0, Math.round(((rawBytes - trimmedBytes) / rawBytes) * 1000) / 10)
      : 0;

  return {
    engine: 'plain-code-deterministic-v1',
    llmUsed: false,
    stats: {
      rawLines: expandedLines.length,
      rawBytes,
      trimmedLines: entries.length,
      trimmedBytes,
      noiseDropped,
      duplicatesCollapsed,
      stackFramesFolded,
      redactionsApplied,
      reductionPercent,
    },
    topErrors,
    entries,
  };
}

export function trimNetworkCalls(
  rawCalls: NetworkCallEntry[],
  maxCalls = 60,
): TrimmedNetworkResult {
  let failedCalls = 0;
  let slowCalls = 0;
  let cachedCalls = 0;
  let collapsedSuccessCalls = 0;

  interface IndexedCall {
    order: number;
    important: boolean;
    entry: NetworkCallEntry & { occurrences?: number };
  }

  const importantList: IndexedCall[] = [];
  const collapsedMap = new Map<string, IndexedCall>();
  const collapsedList: IndexedCall[] = [];

  rawCalls.forEach((call, idx) => {
    const isFailed = !call.ok || call.status >= 400 || Boolean(call.error);
    const isSlow = call.durationMs >= 1000;
    const isCached = Boolean(call.cacheControl);

    if (isFailed) failedCalls += 1;
    if (isSlow) slowCalls += 1;
    if (isCached) cachedCalls += 1;

    if (isFailed || isSlow || isCached) {
      importantList.push({
        order: idx,
        important: true,
        entry: { ...call },
      });
      return;
    }

    const key = `${call.method.toUpperCase()} ${normalizeUrl(call.url)}`;
    const existing = collapsedMap.get(key);
    if (existing) {
      existing.entry.occurrences = (existing.entry.occurrences ?? 1) + 1;
      existing.entry.timestamp = call.timestamp;
      existing.entry.durationMs = call.durationMs;
      existing.order = idx;
      collapsedSuccessCalls += 1;
    } else {
      const item: IndexedCall = {
        order: idx,
        important: false,
        entry: { ...call, occurrences: 1 },
      };
      collapsedMap.set(key, item);
      collapsedList.push(item);
    }
  });

  const remainingSlots = Math.max(0, maxCalls - importantList.length);
  const keptCollapsed =
    collapsedList.length <= remainingSlots
      ? collapsedList
      : collapsedList.slice(collapsedList.length - remainingSlots);

  const combined = [...importantList, ...keptCollapsed].sort(
    (a, b) => a.order - b.order,
  );

  return {
    stats: {
      rawCalls: rawCalls.length,
      trimmedCalls: combined.length,
      failedCalls,
      slowCalls,
      cachedCalls,
      collapsedSuccessCalls,
    },
    calls: combined.map((item) => item.entry),
  };
}
