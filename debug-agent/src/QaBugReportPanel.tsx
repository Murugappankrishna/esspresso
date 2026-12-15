import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bug,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  GitPullRequest,
  Loader2,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { trimConsoleLogs, trimNetworkCalls } from './logTrimmer';
import { qaTelemetry } from './qaTelemetry';
import type {
  BugSeverity,
  CollectedBugContext,
  InvestigationResponse,
  ScreenshotAttachment,
  ScreenshotSource,
  TelemetrySnapshot,
} from './types';

export interface QaBugReportPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onCollect?: (bundle: CollectedBugContext) => void;
  agentApiUrl?: string;
}

const SEVERITIES: BugSeverity[] = ['P0', 'P1', 'P2', 'P3'];
const ACCEPTED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function estimateBase64Bytes(dataUrl: string): number {
  const idx = dataUrl.indexOf(',');
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  return Math.floor((b64.length * 3) / 4);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function createId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`;
}

export function QaBugReportPanel({
  isOpen,
  onClose,
  onCollect,
  agentApiUrl = 'http://localhost:8090',
}: QaBugReportPanelProps) {
  const [activeTab, setActiveTab] = useState<'report' | 'context' | 'rca'>('report');
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(() =>
    qaTelemetry.getSnapshot(),
  );

  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState<BugSeverity>('P1');
  const [reporter, setReporter] = useState('QA');
  const [orderId, setOrderId] = useState('');
  const [description, setDescription] = useState('');
  const [stepsToReproduce, setStepsToReproduce] = useState('');
  const [expectedBehavior, setExpectedBehavior] = useState('');
  const [actualBehavior, setActualBehavior] = useState('');
  const [screenshots, setScreenshots] = useState<ScreenshotAttachment[]>([]);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [collectedBundle, setCollectedBundle] =
    useState<CollectedBugContext | null>(null);
  const [investigating, setInvestigating] = useState(false);
  const [investigation, setInvestigation] =
    useState<InvestigationResponse | null>(null);
  const [raisingPr, setRaisingPr] = useState(false);

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    browser: true,
    crashes: true,
    logs: true,
    network: true,
    screenshots: true,
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTelemetry(qaTelemetry.getSnapshot());
    return qaTelemetry.subscribe((snap) => setTelemetry(snap));
  }, [isOpen]);

  const addScreenshotFiles = useCallback(
    async (files: FileList | File[], source: ScreenshotSource) => {
      setErrorMsg(null);
      const list = Array.from(files).filter((f) => ACCEPTED_TYPES.has(f.type));
      if (list.length === 0) {
        setErrorMsg('Only PNG, JPEG, or WebP images are supported.');
        return;
      }
      const next: ScreenshotAttachment[] = [];
      for (const file of list) {
        try {
          const dataUrl = await readFileAsDataUrl(file);
          next.push({
            id: createId('shot'),
            filename:
              file.name ||
              `${source}-${Date.now()}.${file.type.split('/')[1] || 'png'}`,
            mimeType: file.type,
            source,
            dataUrl,
            sizeBytes: file.size || estimateBase64Bytes(dataUrl),
          });
        } catch (err) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Failed to load screenshot',
          );
        }
      }
      if (next.length > 0) {
        setScreenshots((prev) => [...prev, ...next]);
      }
    },
    [],
  );

  useEffect(() => {
    if (!isOpen) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && ACCEPTED_TYPES.has(item.type)) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void addScreenshotFiles(imageFiles, 'paste');
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose, addScreenshotFiles]);

  const handleCaptureScreen = async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setErrorMsg('Screen capture is unavailable in this browser.');
      return;
    }
    setCapturing(true);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { preferCurrentTab: true } as MediaTrackConstraints,
      });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error('Failed to load screen frame'));
      });
      await video.play();
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/png');
      setScreenshots((prev) => [
        ...prev,
        {
          id: createId('shot'),
          filename: `capture-${Date.now()}.png`,
          mimeType: 'image/png',
          source: 'capture',
          dataUrl,
          sizeBytes: estimateBase64Bytes(dataUrl),
        },
      ]);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg('Screen capture cancelled.');
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : 'Screen capture failed.',
        );
      }
    } finally {
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
      }
      setCapturing(false);
    }
  };

  const handleCollect = () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMsg('Bug title is required before collecting context.');
      return;
    }
    setErrorMsg(null);

    const snapshot = qaTelemetry.getSnapshot();
    const keywords = [
      orderId.trim(),
      snapshot.browserInfo.attendeeId || '',
      snapshot.browserInfo.baristaId || '',
    ].filter((k) => k.length > 0);

    const consoleLogs = trimConsoleLogs(snapshot.consoleLogs, { keywords });
    const networkCalls = trimNetworkCalls(snapshot.networkCalls);

    const bundle: CollectedBugContext = {
      id: createId('bug'),
      collectedAt: new Date().toISOString(),
      collector: 'context_collector',
      llmUsed: false,
      bugReport: {
        title: trimmedTitle,
        severity,
        description: description.trim(),
        stepsToReproduce: stepsToReproduce.trim(),
        expectedBehavior: expectedBehavior.trim(),
        actualBehavior: actualBehavior.trim(),
        reporter: reporter.trim() || 'QA',
        ...(orderId.trim() ? { orderId: orderId.trim() } : {}),
      },
      browserInfo: snapshot.browserInfo,
      crashData: { jsErrors: snapshot.jsErrors },
      consoleLogs,
      networkCalls,
      screenshots: screenshots.map(({ filename, mimeType, source, sizeBytes, dataUrl }) => ({
        filename,
        mimeType,
        source,
        sizeBytes,
        dataUrl,
      })),
    };

    qaTelemetry.logBundleToConsole(bundle);
    onCollect?.(bundle);
    setCollectedBundle(bundle);
    setInvestigation(null);
    setStatusBanner('Logged to browser console — ready to investigate with Strands');
    setActiveTab('context');
  };

  const handleInvestigateWithStrands = async (bundleToUse?: CollectedBugContext) => {
    const targetBundle = bundleToUse ?? collectedBundle;
    if (!targetBundle) {
      setErrorMsg('Collect a bug bundle first before invoking Strands.');
      return;
    }
    setErrorMsg(null);
    setInvestigating(true);
    setActiveTab('rca');
    try {
      const res = await fetch(`${agentApiUrl.replace(/\/$/, '')}/api/investigate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(targetBundle),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        const detail =
          typeof errBody?.detail === 'string'
            ? errBody.detail
            : `Strands agent returned HTTP ${res.status}`;
        throw new Error(detail);
      }
      const data = (await res.json()) as InvestigationResponse;
      setInvestigation(data);
      setStatusBanner(
        `Strands RCA completed in ${(data.total_duration_ms / 1000).toFixed(1)}s (${data.node_execution_order.length} nodes)`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Failed to reach Strands Debug Agent on localhost:8090',
      );
    } finally {
      setInvestigating(false);
    }
  };

  const handleRaiseDraftPr = async () => {
    if (!investigation?.validation?.verified_diff) return;
    setErrorMsg(null);
    setRaisingPr(true);
    try {
      const res = await fetch(`${agentApiUrl.replace(/\/$/, '')}/api/pr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bug_id: investigation.bug_id,
          pr_title: investigation.repair?.pr_title || `Fix ${investigation.bug_id}`,
          pr_summary: investigation.repair?.pr_summary || '',
          verified_diff: investigation.validation.verified_diff,
          root_cause_summary: investigation.rca?.root_cause_summary || '',
          feature_flag_mitigation:
            investigation.repair?.feature_flag_mitigation?.rollback_snippet || null,
          user_timeline: investigation.rca?.user_timeline || [],
          telemetry_evidence: investigation.rca?.telemetry_evidence || [],
          validation_checks: investigation.validation.checks.map(
            (c) => `${c.passed ? 'PASS' : 'FAIL'}: ${c.command} — ${c.output_summary}`,
          ),
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(
          typeof errBody?.detail === 'string'
            ? errBody.detail
            : `Failed to raise Draft PR (HTTP ${res.status})`,
        );
      }
      const pr = await res.json();
      setInvestigation((prev) => (prev ? { ...prev, pr } : prev));
      setStatusBanner(`Draft PR #${pr.pr_number} created on branch ${pr.branch}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to raise Draft PR');
    } finally {
      setRaisingPr(false);
    }
  };

  const handleCopyJson = async () => {
    if (!collectedBundle) return;
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(collectedBundle, null, 2),
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setErrorMsg('Failed to copy JSON to clipboard.');
    }
  };

  const handleDownloadJson = () => {
    if (!collectedBundle) return;
    const blob = new Blob([JSON.stringify(collectedBundle, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${collectedBundle.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleSection = (key: string) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  if (!isOpen) return null;

  const failedNetworkCount = telemetry.networkCalls.filter(
    (c) => !c.ok || c.status >= 400 || Boolean(c.error),
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#2C1810]/50 backdrop-blur-[1px]">
      <div className="flex-1" onClick={onClose} aria-hidden="true" />
      <aside
        aria-label="QA Context Collector"
        className="flex h-full w-full max-w-xl flex-col border-l border-[#D4A574]/40 bg-[#F5EDE4] text-[#2C1810] shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-[#6F4E37]/30 bg-[#4A2C2A] px-5 py-3.5 text-[#F5EDE4]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#6F4E37] text-[#D4A574]">
              <Bug className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                context_collector
              </h2>
              <p className="text-[11px] text-[#E8C9A6]">
                Client-only QA telemetry • Zero LLM
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#E8C9A6] transition hover:bg-white/10 hover:text-white"
            aria-label="Close QA panel"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <nav className="flex border-b border-[#D4A574]/35 bg-white px-5">
          {(['report', 'context', 'rca'] as const).map((tab) => {
            const active = activeTab === tab;
            const label =
              tab === 'report'
                ? 'Report Bug'
                : tab === 'context'
                  ? 'Collected Context'
                  : 'Strands RCA';
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`border-b-2 px-3 py-2.5 text-xs font-semibold transition ${
                  active
                    ? 'border-[#4A2C2A] text-[#4A2C2A]'
                    : 'border-transparent text-[#6F4E37] hover:text-[#4A2C2A]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </nav>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {statusBanner && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900">
              <span>{statusBanner}</span>
              <button
                type="button"
                onClick={() => setStatusBanner(null)}
                className="text-emerald-700 hover:text-emerald-950"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {errorMsg && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {activeTab === 'report' ? (
            <div className="space-y-4">
              {/* Auto-Collected Evidence Bar */}
              <div className="rounded-xl border border-[#D4A574]/40 bg-white p-3 shadow-xs">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#6F4E37]">
                    Auto-Collected Evidence
                  </span>
                  <button
                    type="button"
                    onClick={() => qaTelemetry.clear()}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-[#6F4E37] hover:bg-[#F5EDE4]"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  <span className="rounded-full bg-[#F5EDE4] px-2.5 py-1 font-medium text-[#4A2C2A]">
                    Browser: {telemetry.browserInfo.route}
                  </span>
                  <span className="rounded-full bg-[#F5EDE4] px-2.5 py-1 font-medium text-[#4A2C2A]">
                    Console: {telemetry.consoleLogs.length}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#F5EDE4] px-2.5 py-1 font-medium text-[#4A2C2A]">
                    Network: {telemetry.networkCalls.length}
                    {failedNetworkCount > 0 && (
                      <span className="rounded-full bg-rose-600 px-1.5 py-0.2 text-[10px] font-bold text-white">
                        {failedNetworkCount} failed
                      </span>
                    )}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-1 font-medium ${
                      telemetry.jsErrors.length > 0
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-[#F5EDE4] text-[#4A2C2A]'
                    }`}
                  >
                    JS Crashes: {telemetry.jsErrors.length}
                  </span>
                </div>
              </div>

              {/* Bug Report Form */}
              <div className="space-y-3 rounded-xl border border-[#D4A574]/40 bg-white p-4 shadow-xs">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#4A2C2A]">
                    Title <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g., Order status stays PENDING after barista accept"
                    className="w-full rounded-lg border border-[#D4A574]/60 bg-[#F5EDE4]/40 px-3 py-2 text-xs focus:border-[#6F4E37] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4A2C2A]">
                      Severity
                    </label>
                    <select
                      value={severity}
                      onChange={(e) =>
                        setSeverity(e.target.value as BugSeverity)
                      }
                      className="w-full rounded-lg border border-[#D4A574]/60 bg-[#F5EDE4]/40 px-2.5 py-2 text-xs focus:border-[#6F4E37] focus:outline-none"
                    >
                      {SEVERITIES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4A2C2A]">
                      Reporter
                    </label>
                    <input
                      type="text"
                      value={reporter}
                      onChange={(e) => setReporter(e.target.value)}
                      className="w-full rounded-lg border border-[#D4A574]/60 bg-[#F5EDE4]/40 px-2.5 py-2 text-xs focus:border-[#6F4E37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4A2C2A]">
                      Order ID (opt)
                    </label>
                    <input
                      type="text"
                      value={orderId}
                      onChange={(e) => setOrderId(e.target.value)}
                      placeholder="UUID"
                      className="w-full rounded-lg border border-[#D4A574]/60 bg-[#F5EDE4]/40 px-2.5 py-2 font-mono text-xs focus:border-[#6F4E37] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#4A2C2A]">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="What happened?"
                    className="w-full rounded-lg border border-[#D4A574]/60 bg-[#F5EDE4]/40 px-3 py-2 text-xs focus:border-[#6F4E37] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#4A2C2A]">
                    Steps to Reproduce
                  </label>
                  <textarea
                    rows={2}
                    value={stepsToReproduce}
                    onChange={(e) => setStepsToReproduce(e.target.value)}
                    placeholder="1. Open Attendee view..."
                    className="w-full rounded-lg border border-[#D4A574]/60 bg-[#F5EDE4]/40 px-3 py-2 text-xs focus:border-[#6F4E37] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4A2C2A]">
                      Expected Behavior
                    </label>
                    <textarea
                      rows={2}
                      value={expectedBehavior}
                      onChange={(e) => setExpectedBehavior(e.target.value)}
                      className="w-full rounded-lg border border-[#D4A574]/60 bg-[#F5EDE4]/40 px-2.5 py-2 text-xs focus:border-[#6F4E37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#4A2C2A]">
                      Actual Behavior
                    </label>
                    <textarea
                      rows={2}
                      value={actualBehavior}
                      onChange={(e) => setActualBehavior(e.target.value)}
                      className="w-full rounded-lg border border-[#D4A574]/60 bg-[#F5EDE4]/40 px-2.5 py-2 text-xs focus:border-[#6F4E37] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Screenshots */}
              <div className="space-y-2.5 rounded-xl border border-[#D4A574]/40 bg-white p-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#4A2C2A]">
                    Screenshots ({screenshots.length})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={capturing}
                      onClick={() => void handleCaptureScreen()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#4A2C2A] px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#6F4E37] disabled:opacity-50"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      {capturing ? 'Capturing...' : 'Capture Screen'}
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4A574] bg-[#F5EDE4] px-2.5 py-1.5 text-[11px] font-semibold text-[#4A2C2A] transition hover:bg-[#EBDDCB]"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Upload Screenshot
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.length) {
                          void addScreenshotFiles(e.target.files, 'upload');
                          e.target.value = '';
                        }
                      }}
                    />
                  </div>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    if (e.dataTransfer.files?.length) {
                      void addScreenshotFiles(e.dataTransfer.files, 'upload');
                    }
                  }}
                  className={`rounded-lg border border-dashed px-3 py-3 text-center text-[11px] transition ${
                    isDragging
                      ? 'border-[#4A2C2A] bg-[#EBDDCB]/60 text-[#4A2C2A]'
                      : 'border-[#D4A574] bg-[#F5EDE4]/40 text-[#6F4E37]'
                  }`}
                >
                  Drop PNG/JPEG/WebP here, or press{' '}
                  <kbd className="rounded bg-white px-1 py-0.5 font-mono text-[10px] shadow-2xs">
                    Cmd/Ctrl+V
                  </kbd>{' '}
                  to paste from clipboard
                </div>

                {screenshots.length > 0 && (
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    {screenshots.map((shot) => (
                      <div
                        key={shot.id}
                        className="relative overflow-hidden rounded-lg border border-[#D4A574]/50 bg-[#F5EDE4]/40"
                      >
                        <img
                          src={shot.dataUrl}
                          alt={shot.filename}
                          className="h-24 w-full object-cover"
                        />
                        <div className="flex items-center justify-between gap-1 px-2 py-1 text-[10px]">
                          <span className="rounded bg-[#4A2C2A] px-1.5 py-0.5 font-semibold capitalize text-white">
                            {shot.source === 'capture'
                              ? 'Capture'
                              : shot.source === 'paste'
                                ? 'Paste'
                                : 'Upload'}
                          </span>
                          <span className="truncate text-[#6F4E37]">
                            {formatBytes(shot.sizeBytes)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setScreenshots((prev) =>
                              prev.filter((s) => s.id !== shot.id),
                            )
                          }
                          aria-label={`Remove ${shot.filename}`}
                          className="absolute right-1.5 top-1.5 rounded-full bg-[#2C1810]/75 p-1 text-white hover:bg-rose-700"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleCollect}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#4A2C2A] px-4 py-3 text-xs font-bold text-white shadow-sm transition hover:bg-[#6F4E37]"
              >
                <Terminal className="h-4 w-4 text-[#D4A574]" />
                Collect &amp; Console Log (No LLM)
              </button>
            </div>
          ) : activeTab === 'context' ? (
            !collectedBundle ? (
              <div className="rounded-xl border border-[#D4A574]/40 bg-white p-6 text-center text-xs text-[#6F4E37]">
                No context collected yet. Fill out the Report Bug tab and click{' '}
                <strong>Collect &amp; Console Log (No LLM)</strong>.
              </div>
            ) : (
              <div className="space-y-3.5">
              {/* Plain-Code Trimmer Stats */}
              <div className="rounded-xl border border-[#D4A574]/50 bg-white p-3.5 shadow-xs">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-bold text-[#4A2C2A]">
                    Plain-Code Trimmer Stats
                  </span>
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                    0 LLM tokens used
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-lg bg-[#F5EDE4] px-2.5 py-2">
                    <div className="text-[#6F4E37]">Console</div>
                    <div className="font-semibold text-[#2C1810]">
                      {collectedBundle.consoleLogs.stats.rawLines} →{' '}
                      {collectedBundle.consoleLogs.stats.trimmedLines} (
                      {collectedBundle.consoleLogs.stats.reductionPercent}%
                      reduced)
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#F5EDE4] px-2.5 py-2">
                    <div className="text-[#6F4E37]">Network</div>
                    <div className="font-semibold text-[#2C1810]">
                      {collectedBundle.networkCalls.stats.rawCalls} →{' '}
                      {collectedBundle.networkCalls.stats.trimmedCalls} (
                      {collectedBundle.networkCalls.stats.failedCalls} failed)
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={investigating}
                  onClick={() => void handleInvestigateWithStrands()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-800 disabled:opacity-60"
                >
                  {investigating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {investigating ? 'Running Strands Graph...' : 'Investigate with Strands'}
                </button>
                <button
                  type="button"
                  onClick={() => qaTelemetry.logBundleToConsole(collectedBundle)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#4A2C2A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#6F4E37]"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  Log Again to Console
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyJson()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4A574] bg-white px-3 py-1.5 text-xs font-semibold text-[#4A2C2A] hover:bg-[#EBDDCB]/50"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-700" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? 'Copied' : 'Copy JSON'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadJson}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4A574] bg-white px-3 py-1.5 text-xs font-semibold text-[#4A2C2A] hover:bg-[#EBDDCB]/50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download JSON
                </button>
              </div>

              {/* Collapsible Browser Info */}
              <CollapsibleSection
                title="Browser Info"
                open={openSections.browser}
                onToggle={() => toggleSection('browser')}
              >
                <pre className="overflow-x-auto font-mono text-[11px] text-[#2C1810]">
                  {JSON.stringify(collectedBundle.browserInfo, null, 2)}
                </pre>
              </CollapsibleSection>

              {/* Collapsible JS Crashes */}
              <CollapsibleSection
                title={`JS Crashes (${collectedBundle.crashData.jsErrors.length})`}
                open={openSections.crashes}
                onToggle={() => toggleSection('crashes')}
              >
                {collectedBundle.crashData.jsErrors.length === 0 ? (
                  <p className="text-[11px] text-[#6F4E37]">
                    No uncaught JS errors recorded.
                  </p>
                ) : (
                  <div className="space-y-1.5 font-mono text-[11px]">
                    {collectedBundle.crashData.jsErrors.map((err, i) => (
                      <div
                        key={i}
                        className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-rose-900"
                      >
                        <div className="font-semibold">
                          [{err.type}] {err.message}
                        </div>
                        {err.stack && (
                          <pre className="mt-1 overflow-x-auto text-[10px] text-rose-800">
                            {err.stack}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </CollapsibleSection>

              {/* Collapsible Trimmed Console Logs */}
              <CollapsibleSection
                title={`Trimmed Console Logs (${collectedBundle.consoleLogs.entries.length})`}
                open={openSections.logs}
                onToggle={() => toggleSection('logs')}
              >
                {collectedBundle.consoleLogs.entries.length === 0 ? (
                  <p className="text-[11px] text-[#6F4E37]">
                    No console log entries retained.
                  </p>
                ) : (
                  <div className="max-h-56 space-y-1 overflow-y-auto font-mono text-[11px]">
                    {collectedBundle.consoleLogs.entries.map((entry, idx) => (
                      <div
                        key={idx}
                        className={`rounded px-2 py-1 ${
                          entry.level === 'error'
                            ? 'bg-rose-50 text-rose-900'
                            : entry.level === 'warn'
                              ? 'bg-amber-50 text-amber-900'
                              : 'bg-[#F5EDE4]/60 text-[#2C1810]'
                        }`}
                      >
                        {entry.occurrences > 1 && (
                          <span className="mr-1.5 rounded bg-[#4A2C2A] px-1 py-0.5 text-[9px] font-bold text-white">
                            x{entry.occurrences}
                          </span>
                        )}
                        <span className="break-all">{entry.line}</span>
                      </div>
                    ))}
                  </div>
                )}
              </CollapsibleSection>

              {/* Collapsible Network Calls */}
              <CollapsibleSection
                title={`Network Calls (${collectedBundle.networkCalls.calls.length})`}
                open={openSections.network}
                onToggle={() => toggleSection('network')}
              >
                {collectedBundle.networkCalls.calls.length === 0 ? (
                  <p className="text-[11px] text-[#6F4E37]">
                    No fetch network calls recorded.
                  </p>
                ) : (
                  <div className="max-h-56 space-y-1 overflow-y-auto font-mono text-[11px]">
                    {collectedBundle.networkCalls.calls.map((call, idx) => {
                      const failed =
                        !call.ok || call.status >= 400 || Boolean(call.error);
                      return (
                        <div
                          key={idx}
                          className={`rounded border px-2 py-1.5 ${
                            failed
                              ? 'border-rose-300 bg-rose-50 text-rose-900'
                              : 'border-[#D4A574]/30 bg-[#F5EDE4]/50 text-[#2C1810]'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-semibold">
                              {call.method} {call.status || 'ERR'}{' '}
                              {call.occurrences && call.occurrences > 1
                                ? `(x${call.occurrences})`
                                : ''}
                            </span>
                            <span>{call.durationMs}ms</span>
                          </div>
                          <div className="truncate text-[10px] opacity-85">
                            {call.url}
                          </div>
                          {call.cacheControl && (
                            <div className="mt-0.5 inline-block rounded bg-amber-100 px-1.5 py-0.2 text-[10px] font-semibold text-amber-900">
                              Cache-Control: {call.cacheControl}
                            </div>
                          )}
                          {call.error && (
                            <div className="mt-0.5 text-[10px] font-semibold text-rose-700">
                              Error: {call.error}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </CollapsibleSection>

              {/* Collapsible Screenshots */}
              <CollapsibleSection
                title={`Screenshots (${collectedBundle.screenshots.length})`}
                open={openSections.screenshots}
                onToggle={() => toggleSection('screenshots')}
              >
                {collectedBundle.screenshots.length === 0 ? (
                  <p className="text-[11px] text-[#6F4E37]">
                    No screenshots attached.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {collectedBundle.screenshots.map((shot, idx) => (
                      <div
                        key={idx}
                        className="overflow-hidden rounded-lg border border-[#D4A574]/40"
                      >
                        <img
                          src={shot.dataUrl}
                          alt={shot.filename}
                          className="h-24 w-full object-cover"
                        />
                        <div className="flex justify-between bg-[#F5EDE4] px-2 py-1 text-[10px] text-[#4A2C2A]">
                          <span>{shot.source}</span>
                          <span>{formatBytes(shot.sizeBytes)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CollapsibleSection>
            </div>
            )
          ) : (
            <div className="space-y-3.5">
              {investigating ? (
                <div className="rounded-xl border border-emerald-300 bg-white p-5 text-xs shadow-xs space-y-3">
                  <div className="flex items-center gap-2 font-bold text-emerald-800">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Running Strands Classification &amp; Parallel RCA Graph...
                  </div>
                  <p className="text-[11px] text-[#6F4E37]">
                    Pipeline: <code className="font-mono">context_normalizer</code> (No LLM) →{' '}
                    <code className="font-mono">classifier</code> → parallel{' '}
                    <code className="font-mono">[telemetry, breadcrumbs, code]</code> →{' '}
                    <code className="font-mono">rca_synthesizer</code> →{' '}
                    <code className="font-mono">repair_node</code> ⇄{' '}
                    <code className="font-mono">validation_node</code>
                  </p>
                </div>
              ) : !investigation ? (
                <div className="rounded-xl border border-[#D4A574]/40 bg-white p-6 text-center text-xs text-[#6F4E37] space-y-3">
                  <p>
                    No Strands RCA run yet. Collect a bug bundle first, then click{' '}
                    <strong>Investigate with Strands</strong>.
                  </p>
                  {collectedBundle && (
                    <button
                      type="button"
                      onClick={() => void handleInvestigateWithStrands()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Investigate with Strands
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Header badges */}
                  <div className="rounded-xl border border-[#D4A574]/50 bg-white p-3.5 shadow-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#4A2C2A]">
                        Strands RCA Report
                      </span>
                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                        <span className="rounded-full bg-[#4A2C2A] px-2 py-0.5 font-semibold text-white">
                          {investigation.model_id}
                        </span>
                        <span className="rounded-full bg-[#F5EDE4] px-2 py-0.5 font-semibold text-[#4A2C2A]">
                          {(investigation.total_duration_ms / 1000).toFixed(1)}s
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 font-semibold ${
                            investigation.grafana_mcp_connected
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          Grafana MCP: {investigation.grafana_mcp_connected ? 'connected' : 'offline'}
                        </span>
                      </div>
                    </div>

                    {(investigation.rca || investigation.classification) && (
                      <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                        <span className="rounded-md bg-[#F5EDE4] px-2 py-1 font-semibold text-[#4A2C2A]">
                          Category:{' '}
                          <code className="font-mono">
                            {investigation.rca?.category ?? investigation.classification?.category}
                          </code>
                        </span>
                        <span className="rounded-md bg-[#F5EDE4] px-2 py-1 font-semibold text-[#4A2C2A]">
                          Confidence:{' '}
                          {Math.round(
                            (investigation.rca?.confidence ??
                              investigation.classification?.confidence ??
                              0) * 100,
                          )}
                          %
                        </span>
                        <span
                          className={`rounded-md px-2 py-1 font-semibold ${
                            (investigation.rca?.needs_pr ?? investigation.classification?.needs_pr)
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          Needs PR:{' '}
                          {(investigation.rca?.needs_pr ?? investigation.classification?.needs_pr)
                            ? 'Yes'
                            : 'No'}
                        </span>
                      </div>
                    )}
                  </div>

                  {investigation.rca && (
                    <>
                      <div className="rounded-xl border border-[#D4A574]/50 bg-white p-3.5 shadow-xs space-y-1.5">
                        <div className="text-xs font-bold text-[#4A2C2A]">Root Cause</div>
                        <p className="text-xs leading-relaxed text-[#2C1810]">
                          {investigation.rca.root_cause_summary}
                        </p>
                      </div>

                      {investigation.rca.user_timeline.length > 0 && (
                        <div className="rounded-xl border border-[#D4A574]/40 bg-white p-3.5 shadow-xs space-y-1.5">
                          <div className="text-xs font-bold text-[#4A2C2A]">User Timeline</div>
                          <ol className="list-decimal space-y-1 pl-4 text-[11px] text-[#2C1810]">
                            {investigation.rca.user_timeline.map((step, i) => (
                              <li key={i}>{step}</li>
                            ))}
                          </ol>
                        </div>
                      )}

                      {investigation.rca.telemetry_evidence.length > 0 && (
                        <div className="rounded-xl border border-[#D4A574]/40 bg-white p-3.5 shadow-xs space-y-1.5">
                          <div className="text-xs font-bold text-[#4A2C2A]">
                            Grafana Telemetry Evidence
                          </div>
                          <ul className="list-disc space-y-1 pl-4 text-[11px] text-[#2C1810]">
                            {investigation.rca.telemetry_evidence.map((ev, i) => (
                              <li key={i}>{ev}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {investigation.rca.code_culprits.length > 0 && (
                        <div className="rounded-xl border border-[#D4A574]/40 bg-white p-3.5 shadow-xs space-y-2">
                          <div className="text-xs font-bold text-[#4A2C2A]">Code Culprits</div>
                          {investigation.rca.code_culprits.map((c, i) => (
                            <div
                              key={i}
                              className="rounded-lg border border-[#D4A574]/40 bg-[#F5EDE4]/50 p-2.5 text-[11px]"
                            >
                              <div className="font-mono font-semibold text-[#4A2C2A]">
                                {c.file_path} ({c.symbol_or_lines})
                              </div>
                              <div className="mt-0.5 text-[#2C1810]">{c.reason}</div>
                              {c.recent_commit && (
                                <div className="mt-1 font-mono text-[10px] text-[#6F4E37]">
                                  Commit: {c.recent_commit}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {investigation.rca.recommended_fix.length > 0 && (
                        <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 p-3.5 shadow-xs space-y-1.5">
                          <div className="text-xs font-bold text-emerald-900">
                            Recommended Fix
                          </div>
                          <ol className="list-decimal space-y-1 pl-4 text-[11px] text-emerald-950">
                            {investigation.rca.recommended_fix.map((step, i) => (
                              <li key={i}>{step}</li>
                            ))}
                          </ol>
                        </div>
                      )}
                    </>
                  )}

                  {investigation.repair && (
                    <div className="space-y-3 border-t border-[#D4A574]/50 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#4A2C2A]">
                          Repair Node — Mitigation &amp; Draft Fix
                        </span>
                        <div className="flex flex-wrap gap-1 text-[10px]">
                          {investigation.repair_model_id && (
                            <span className="rounded-full bg-indigo-700 px-2 py-0.5 font-semibold text-white">
                              {investigation.repair_model_id}
                            </span>
                          )}
                          {investigation.repair.skills_used.map((skill) => (
                            <span
                              key={skill}
                              className="rounded-full bg-[#4A2C2A]/10 px-2 py-0.5 font-mono font-semibold text-[#4A2C2A]"
                            >
                              {skill}
                            </span>
                          ))}
                        </div>
                      </div>

                      {investigation.repair.feature_flag_mitigation?.matched && (
                        <div className="rounded-xl border border-amber-400 bg-amber-50 p-3.5 shadow-xs space-y-1.5">
                          <div className="text-xs font-bold text-amber-950">
                            Mitigate First — Feature Flag Rollback Match
                          </div>
                          <div className="font-mono text-[11px] font-semibold text-amber-900">
                            {investigation.repair.feature_flag_mitigation.flag_name}
                            {investigation.repair.feature_flag_mitigation.config_file
                              ? ` (${investigation.repair.feature_flag_mitigation.config_file})`
                              : ''}
                          </div>
                          <p className="text-[11px] text-amber-950">
                            {investigation.repair.feature_flag_mitigation.reason}
                          </p>
                          {investigation.repair.feature_flag_mitigation.rollback_snippet && (
                            <pre className="overflow-x-auto rounded-lg bg-[#2C1810] p-2.5 font-mono text-[10px] text-[#F5EDE4]">
                              {investigation.repair.feature_flag_mitigation.rollback_snippet}
                            </pre>
                          )}
                        </div>
                      )}

                      <div className="rounded-xl border border-[#D4A574]/50 bg-white p-3.5 shadow-xs space-y-2">
                        <div className="text-xs font-bold text-[#4A2C2A]">
                          PR: {investigation.repair.pr_title}
                        </div>
                        <p className="text-[11px] leading-relaxed text-[#2C1810]">
                          {investigation.repair.pr_summary}
                        </p>

                        {investigation.repair.patches.map((patch, i) => (
                          <div
                            key={i}
                            className="space-y-1 rounded-lg border border-[#D4A574]/40 bg-[#F5EDE4]/40 p-2.5"
                          >
                            <div className="font-mono text-[11px] font-semibold text-[#4A2C2A]">
                              {patch.file_path}
                            </div>
                            <div className="text-[11px] text-[#6F4E37]">
                              {patch.explanation}
                            </div>
                            <pre className="overflow-x-auto rounded-lg bg-[#2C1810] p-2.5 font-mono text-[10px] text-[#F5EDE4]">
                              {patch.unified_diff}
                            </pre>
                          </div>
                        ))}

                        {investigation.repair.verification_commands.length > 0 && (
                          <div className="pt-1 space-y-1">
                            <div className="text-[11px] font-bold text-[#4A2C2A]">
                              Verification Commands
                            </div>
                            <pre className="overflow-x-auto rounded-lg bg-[#F5EDE4] p-2 font-mono text-[10px] text-[#2C1810]">
                              {investigation.repair.verification_commands.join('\n')}
                            </pre>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {investigation.validation && (
                    <div className="space-y-2.5 border-t border-[#D4A574]/50 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#4A2C2A]">
                          Validation &amp; Diff Creation
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span
                            className={`rounded-full px-2.5 py-0.5 font-bold ${
                              investigation.validation.passed
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {investigation.validation.passed ? 'PASSED' : 'FAILED'}
                          </span>
                          {investigation.validation.verified_diff && (
                            <>
                              <button
                                type="button"
                                disabled={raisingPr}
                                onClick={() => void handleRaiseDraftPr()}
                                className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2 py-0.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                              >
                                {raisingPr ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <GitPullRequest className="h-3 w-3" />
                                )}
                                {raisingPr ? 'Raising PR...' : 'Raise Draft PR'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const diffText = investigation.validation?.verified_diff;
                                  if (!diffText) return;
                                  const blob = new Blob([diffText], { type: 'text/x-diff' });
                                  const url = URL.createObjectURL(blob);
                                  const a = document.createElement('a');
                                  a.href = url;
                                  a.download = `${investigation.bug_id}.patch`;
                                  a.click();
                                  URL.revokeObjectURL(url);
                                }}
                                className="inline-flex items-center gap-1 rounded-md bg-[#4A2C2A] px-2 py-0.5 font-semibold text-white hover:bg-[#6F4E37]"
                              >
                                <Download className="h-3 w-3" />
                                Download .patch
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="rounded-xl border border-[#D4A574]/50 bg-white p-3.5 shadow-xs space-y-2">
                        <p className="text-[11px] leading-relaxed text-[#2C1810]">
                          {investigation.validation.summary}
                        </p>

                        {investigation.validation.checks.map((chk, i) => (
                          <div
                            key={i}
                            className={`rounded-lg border p-2 text-[11px] ${
                              chk.passed
                                ? 'border-emerald-200 bg-emerald-50/60 text-emerald-950'
                                : 'border-rose-200 bg-rose-50/60 text-rose-950'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 font-mono text-[10px] font-semibold">
                              <span className="truncate">{chk.command}</span>
                              <span>{chk.passed ? 'PASS' : `FAIL (${chk.exit_code})`}</span>
                            </div>
                            <div className="mt-1 text-[10px] opacity-90">
                              {chk.output_summary}
                            </div>
                          </div>
                        ))}

                        {investigation.validation.failure_diagnosis && (
                          <div className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-900">
                            <strong>Failure Diagnosis:</strong>{' '}
                            {investigation.validation.failure_diagnosis}
                          </div>
                        )}

                        {investigation.validation.patch_saved_path && (
                          <div className="font-mono text-[10px] text-[#6F4E37]">
                            Saved patch: {investigation.validation.patch_saved_path}
                          </div>
                        )}

                        {investigation.pr && (
                          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-950">
                            <div>
                              <span className="font-bold">
                                Draft PR #{investigation.pr.pr_number}
                              </span>{' '}
                              <span className="font-mono text-[10px] text-emerald-800">
                                ({investigation.pr.branch} @ {investigation.pr.commit_sha})
                              </span>
                            </div>
                            <a
                              href={investigation.pr.pr_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2 py-1 text-[10px] font-bold text-white hover:bg-emerald-800"
                            >
                              Open PR
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

function CollapsibleSection({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-[#D4A574]/40 bg-white shadow-xs">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-bold text-[#4A2C2A] hover:bg-[#F5EDE4]/50"
      >
        <span>{title}</span>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" />
        )}
      </button>
      {open && (
        <div className="border-t border-[#D4A574]/30 px-3.5 py-2.5">
          {children}
        </div>
      )}
    </div>
  );
}
