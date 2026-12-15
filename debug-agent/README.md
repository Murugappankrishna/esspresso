# `context_collector` — Standalone Zero-LLM QA Context Collector

A self-contained, **client-only React component** (`QaBugReportPanel`) and zero-dependency browser telemetry + deterministic trimming toolkit in `debug-agent/`.

- **No Python server**
- **No Grafana / Loki / Tempo dependency**
- **No LLM calls** (`llmUsed: false`)

## What It Collects

1. **Bug Report Metadata**: Title, severity (`P0`–`P3`), reporter, optional `orderId`, description, steps to reproduce, expected behavior, and actual behavior.
2. **Screenshots**:
   - **Capture Screen** via `navigator.mediaDevices.getDisplayMedia` (grabs 1 frame to `<canvas>` as PNG and stops tracks cleanly)
   - **Upload Screenshot** via file picker or drag-and-drop (`PNG`, `JPEG`, `WebP`)
   - **Clipboard Paste** (`Cmd+V` / `Ctrl+V`) while the panel is open
3. **Browser Info**: `userAgent`, `platform`, `language`, `viewport`, `devicePixelRatio`, `timezone`, `online`, `pageUrl`, `route`, plus `esspresso_attendee_id` / `esspresso_barista_id` from `localStorage`.
4. **Trimmed Browser Console Logs & JS Crashes**: Captures `console.log`/`info`/`warn`/`error` (bounded ring buffer of 500 entries), `window.onerror`, and `window.onunhandledrejection` (100 entries), then runs `trimConsoleLogs` (`plain-code-deterministic-v1`):
   - Redacts `Authorization: Bearer ...`, `api_key=...`, `password=...`, `token=...` → `[REDACTED]`
   - Drops HMR `[vite]`, keep-alive/`ka`/heartbeat chatter, and routine `[INFO]`/`[LOG]` lines unless matching errors, warnings, keywords, or ±2 lines around an error
   - Folds vendor/runtime stack frames (`node_modules/`, `webpack`, `vite/deps`, `chunk-`) into `... [collapsed N vendor frames]`
   - Deduplicates structurally identical lines with `occurrences`
   - Enforces `maxLines` (120) and `maxBytes` (32768) prioritizing errors → warnings → keyword matches → context
5. **Trimmed Network Calls**: Wraps `window.fetch` (bounded ring buffer of 200 entries) capturing status, duration, `Cache-Control`, and errors, then runs `trimNetworkCalls`:
   - Keeps all failed (`!ok || status >= 400 || error`), slow (`>= 1000ms`), and explicitly cached (`Cache-Control`) calls
   - Collapses repeated identical `2xx` calls (`METHOD + normalized URL`) with `occurrences`

## Console Logging & `onCollect` Callback

Clicking **Collect & Console Log (No LLM)**:
- Prints the full `CollectedBugContext` bundle to DevTools via `qaTelemetry.logBundleToConsole(bundle)` using the **original unwrapped** `console.group` / `console.log` / `console.groupEnd` so the telemetry buffer is never polluted.
- Invokes the optional `onCollect?: (bundle: CollectedBugContext) => void` prop for future backend/ticket integration.
- Switches to the **Collected Context** tab with **Copy JSON**, **Download JSON**, and **Log Again to Console** actions.

## Structure

```text
debug-agent/
├── README.md
└── src/
    ├── index.ts              # Public exports
    ├── types.ts              # Bug report, telemetry & bundle types
    ├── qaTelemetry.ts        # Zero-dep browser telemetry singleton
    ├── logTrimmer.ts         # Deterministic zero-LLM console & network trimmers
    └── QaBugReportPanel.tsx  # Slide-over React panel component
```

## Mounting in `frontend/`

1. `frontend/vite.config.ts` aliases `@debug-agent` to `../debug-agent/src` (and dedupes `react`, `react-dom`, `lucide-react`).
2. `frontend/tsconfig.app.json` maps `@debug-agent` to `../debug-agent/src/index.ts` and includes `../debug-agent/src`.
3. `frontend/src/index.css` includes `@source "../../debug-agent/src";` so Tailwind v4 generates all panel utility classes.
4. `frontend/src/main.tsx` calls `qaTelemetry.init()` before mounting React.
5. `frontend/src/App.tsx` mounts `<QaBugReportPanel isOpen={qaPanelOpen} onClose={() => setQaPanelOpen(false)} />` and `frontend/src/components/Header.tsx` provides the **QA Bug** trigger button with a live error/failure badge.
