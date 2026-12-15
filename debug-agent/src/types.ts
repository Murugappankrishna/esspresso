export type BugSeverity = 'P0' | 'P1' | 'P2' | 'P3';

export type ScreenshotSource = 'capture' | 'upload' | 'paste';

export interface JsCrashEntry {
  timestamp: string;
  type: 'error' | 'unhandledrejection';
  message: string;
  source?: string;
  lineno?: number;
  colno?: number;
  stack?: string;
}

export interface NetworkCallEntry {
  timestamp: string;
  method: string;
  url: string;
  status: number;
  durationMs: number;
  ok: boolean;
  cacheControl?: string;
  error?: string;
}

export interface BrowserInfo {
  userAgent: string;
  platform: string;
  language: string;
  viewport: string;
  devicePixelRatio: number;
  timezone: string;
  online: boolean;
  pageUrl: string;
  route: string;
  attendeeId?: string;
  baristaId?: string;
}

export interface ScreenshotAttachment {
  id: string;
  filename: string;
  mimeType: string;
  source: ScreenshotSource;
  dataUrl: string;
  sizeBytes: number;
}

export interface BugReportInput {
  title: string;
  severity: BugSeverity;
  description: string;
  stepsToReproduce: string;
  expectedBehavior: string;
  actualBehavior: string;
  reporter: string;
  orderId?: string;
}

export interface TrimmedLogsResult {
  engine: 'plain-code-deterministic-v1';
  llmUsed: false;
  stats: {
    rawLines: number;
    rawBytes: number;
    trimmedLines: number;
    trimmedBytes: number;
    noiseDropped: number;
    duplicatesCollapsed: number;
    stackFramesFolded: number;
    redactionsApplied: number;
    reductionPercent: number;
  };
  topErrors: Array<{
    signature: string;
    occurrences: number;
    sample: string;
  }>;
  entries: Array<{
    level: string;
    occurrences: number;
    line: string;
    priority: number;
  }>;
}

export interface TrimmedNetworkResult {
  stats: {
    rawCalls: number;
    trimmedCalls: number;
    failedCalls: number;
    slowCalls: number;
    cachedCalls: number;
    collapsedSuccessCalls: number;
  };
  calls: Array<NetworkCallEntry & { occurrences?: number }>;
}

export interface CollectedBugContext {
  id: string;
  collectedAt: string;
  collector: 'context_collector';
  llmUsed: false;
  bugReport: BugReportInput;
  browserInfo: BrowserInfo;
  crashData: {
    jsErrors: JsCrashEntry[];
  };
  consoleLogs: TrimmedLogsResult;
  networkCalls: TrimmedNetworkResult;
  screenshots: Array<{
    filename: string;
    mimeType: string;
    source: ScreenshotSource;
    sizeBytes: number;
    dataUrl: string;
  }>;
}

export interface TelemetrySnapshot {
  jsErrors: JsCrashEntry[];
  consoleLogs: string[];
  networkCalls: NetworkCallEntry[];
  browserInfo: BrowserInfo;
}

export type BugCategory =
  | 'esspresso_code'
  | 'third_party_library'
  | 'infrastructure'
  | 'network';

export interface BugClassification {
  category: BugCategory;
  needs_pr: boolean;
  confidence: number;
  summary: string;
  target_order_ids: string[];
  investigation_questions: string[];
}

export interface CodeCulprit {
  file_path: string;
  symbol_or_lines: string;
  reason: string;
  recent_commit?: string | null;
}

export interface RcaSynthesis {
  category: BugCategory;
  needs_pr: boolean;
  confidence: number;
  root_cause_summary: string;
  user_timeline: string[];
  telemetry_evidence: string[];
  code_culprits: CodeCulprit[];
  recommended_fix: string[];
}

export interface FeatureFlagMitigation {
  matched: boolean;
  flag_name?: string | null;
  config_file?: string | null;
  rollback_snippet?: string | null;
  reason: string;
}

export interface FilePatch {
  file_path: string;
  explanation: string;
  unified_diff: string;
}

export interface RepairProposal {
  skills_used: string[];
  feature_flag_mitigation?: FeatureFlagMitigation | null;
  pr_title: string;
  pr_summary: string;
  patches: FilePatch[];
  verification_commands: string[];
}

export interface ValidationCheckResult {
  command: string;
  passed: boolean;
  exit_code: number;
  output_summary: string;
}

export interface ValidationReport {
  passed: boolean;
  checks: ValidationCheckResult[];
  failure_diagnosis?: string | null;
  verified_diff?: string | null;
  patch_saved_path?: string | null;
  summary: string;
}

export interface CreatePrResponse {
  pr_url: string;
  pr_number: number;
  branch: string;
  draft: boolean;
  commit_sha: string;
}

export interface InvestigationResponse {
  bug_id: string;
  status: string;
  model_id: string;
  repair_model_id?: string | null;
  validation_model_id?: string | null;
  max_turns_guardrail: number;
  grafana_mcp_connected: boolean;
  classification?: BugClassification | null;
  rca?: RcaSynthesis | null;
  repair?: RepairProposal | null;
  validation?: ValidationReport | null;
  pr?: CreatePrResponse | null;
  node_execution_order: string[];
  total_duration_ms: number;
  raw_node_outputs: Record<string, string>;
}
