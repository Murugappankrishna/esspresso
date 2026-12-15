# 4 AM Production Bugs Catalog (`esspresso`)

This document catalogues tricky, real-world **"4 AM production bugs"** — database transaction splits, TOCTOU concurrency races, non-idempotent retries, WebFlux/Reactor backpressure & subscribe races, and browser-divergent caching — tailored to this Spring Boot 4.2 (WebFlux + JDBC + PostgreSQL + WebSocket + OTEL-LGTM) stack.

> **Backend-Only Implementation:** Only the **Backend (BE)** bugs listed in Section 1 are wired into the Spring Boot application. They are enabled in [`src/main/resources/application.yaml`](src/main/resources/application.yaml) under `esspresso.bugs` (and disabled in [`src/test/resources/application.yaml`](src/test/resources/application.yaml) so the standard integration suite remains deterministic).

---

## Configuration Flags (`esspresso.bugs`)

In [`src/main/resources/application.yaml`](src/main/resources/application.yaml):

```yaml
esspresso:
  bugs:
    enabled: true
    stale-cache-headers: true
    toctou-daily-limit: true
    non-transactional-split: true
    non-idempotent-retry: true
    ws-subscribe-race: true
```

Set `esspresso.bugs.enabled: false` (or turn off individual flags) to restore normal behavior.

---

## 1. Implemented Backend (BE) 4 AM Bugs

### Bug 1: Browser-Divergent Stale HTTP Caching (`stale-cache-headers`)
- **Code:** `staleCacheHeaderWebFilter` in [`WebConfig.java`](src/main/java/space/murugappan/esspresso/config/WebConfig.java)
- **What Happens:** `GET /orders` and `GET /config/{eventId}` return `Cache-Control: public, max-age=30`.
- **Why It Hits One Browser and Not Another:**
  - Safari/WebKit strictly caches `fetch('/orders')` and `fetch('/config/coffee-shop')` for 30 seconds — a user in Safari still sees the store as **Open** after a barista closes it, or misses newly queued orders, while a developer in Chrome (with DevTools "Disable cache" enabled or hard-refreshing) sees fresh database state.
- **How to Trigger:**
  ```bash
  curl -i "http://localhost:8080/orders?eventId=coffee-shop"
  # Observe: Cache-Control: public, max-age=30
  ```
- **What to Look For in Grafana:**
  - **Tempo:** Zero backend spans appear when the affected browser refreshes `/orders` or `/config/coffee-shop` within 30s (requests never leave the browser cache).
  - **Prometheus:** `http_server_requests_seconds_count{uri="/orders"}` stops incrementing for cached clients despite user refreshes.

---

### Bug 2: TOCTOU Daily-Limit Bypass + `ForkJoinPool.commonPool()` Slowdown (`toctou-daily-limit`)
- **Code:** `executeInitialWorkflow` (`fetch-attendee-orders` + validation check) in [`OrderWorkflowService.java`](src/main/java/space/murugappan/esspresso/workflow/OrderWorkflowService.java)
- **What Happens:**
  1. `initialize-order` inserts a `PENDING` row in `orders` outside any DB transaction or advisory lock.
  2. `fetch-attendee-orders` runs on `ForkJoinPool.commonPool()` via `CompletableFuture.supplyAsync(...)` with a simulated `150ms` slow query/missing-index delay while a `Schedulers.boundedElastic()` thread blocks on `.join()`.
  3. Validation ignores `PENDING` rows (`o.status() != OrderStatus.PENDING`), mimicking a "fix" meant to stop in-flight orders from blocking each other.
- **4 AM Symptom:** Two concurrent `POST /orders` requests (e.g., double-tap on mobile Safari, retry on flaky Wi-Fi, or two tabs) from an attendee who already has 2 orders (`maxOrdersPerAttendee = 3`) both pass validation and both transition to `QUEUED` — bypassing the daily limit (`4+` active orders). Under burst load, `ForkJoinPool.commonPool()` stalls.
- **How to Trigger:**
  ```bash
  ATTENDEE="race-user-1"
  for i in 1 2 3 4; do
    curl -s -X POST http://localhost:8080/orders \
      -H 'Content-Type: application/json' \
      -d "{\"attendeeId\":\"$ATTENDEE\",\"eventId\":\"coffee-shop\",\"orderDetails\":{\"drinkType\":\"latte\",\"size\":\"medium\"}}" &
  done
  wait
  curl -s "http://localhost:8080/orders?eventId=coffee-shop"
  ```
- **What to Look For in Grafana:**
  - **Tempo:** Multiple overlapping `esspresso.workflow.execution` traces where `esspresso.workflow.step` (`step.name=fetch-attendee-orders`) takes `~150ms+` concurrently.
  - **Prometheus:** `esspresso_workflow_step_seconds_max{step_name="fetch-attendee-orders"}` spikes and `esspresso_orders_queued_total` exceeds `maxOrdersPerAttendee` per attendee.

---

### Bug 3: Non-Transactional Multi-Table Split (`non-transactional-split`)
- **Code:** `handleCallback` (`ACCEPT` branch) in [`OrderWorkflowService.java`](src/main/java/space/murugappan/esspresso/workflow/OrderWorkflowService.java)
- **What Happens:** `durableCallbackRepository.resolveCallbackAtomically(...)` commits `durable_callbacks.status = 'SUCCEEDED'` immediately (no `@Transactional` boundary). On **every 4th accept** OR any order with `"extra hot"` in `customizations`, a simulated transient error throws inside `update-status-accepted` *after* the callback row has already committed.
- **4 AM Symptom:**
  - The callback is permanently `SUCCEEDED` in `durable_callbacks`, while `orders` remains stuck in `QUEUED` / `WAITING_ACCEPTANCE`.
  - Every subsequent barista click on **Accept** fails with `409 Conflict` (`Callback ... for order ... was already resolved`).
- **How to Trigger:**
  ```bash
  ORDER_ID=$(curl -s -X POST http://localhost:8080/orders \
    -H 'Content-Type: application/json' \
    -d '{"attendeeId":"split-user","eventId":"coffee-shop","orderDetails":{"drinkType":"latte","size":"large","customizations":["extra hot"]}}' \
    | jq -r '.orderId')
  sleep 1
  curl -i -X POST "http://localhost:8080/barista/accept/$ORDER_ID" -H 'Content-Type: application/json' -d '{"baristaId":"barista-1"}'
  # 1st call fails 500; retry returns 409 Conflict ("Callback ... was already resolved") while order stays QUEUED!
  ```
- **What to Look For in Grafana:**
  - **Tempo:** Initial `POST /barista/accept/{orderId}` trace shows `esspresso.workflow.step` (`step.name=update-status-accepted`, `error=true`).
  - **Loki:** Query `{service_name="esspresso"}` to see the exception stack trace followed by `409 Conflict` `InvalidOrderStateException` logs on retries.

---

### Bug 4: Non-Idempotent Retry Side Effects + Metric Drift (`non-idempotent-retry`)
- **Code:** `executeInitialWorkflow` (`initialize-order` step) in [`OrderWorkflowService.java`](src/main/java/space/murugappan/esspresso/workflow/OrderWorkflowService.java) and retry loop in [`DurableStepExecutor.java`](src/main/java/space/murugappan/esspresso/workflow/DurableStepExecutor.java)
- **What Happens:** `initialize-order` inserts into `orders` and increments `esspresso.orders.placed` inside a step retried up to `max-retry-attempts: 3`. On **every 5th order** OR any order with `drinkType: "cortado"`, a transient failure occurs *after* `orderRepository.insert(record)` and `placedCounter.increment()`.
- **4 AM Symptom:**
  - Attempt 1 commits the `PENDING` row and increments `esspresso_orders_placed_total`.
  - Attempts 2 and 3 retry `orderRepository.insert(record)` and fail with `DuplicateKeyException` (`orders_pkey`).
  - The step ends in `StepFailed`, leaving the order orphaned in `PENDING` forever while `esspresso_orders_placed_total` drifts above `queued + cancelled`.
- **How to Trigger:**
  ```bash
  curl -i -X POST http://localhost:8080/orders \
    -H 'Content-Type: application/json' \
    -d '{"attendeeId":"retry-user","eventId":"coffee-shop","orderDetails":{"drinkType":"cortado","size":"small"}}'
  ```
- **What to Look For in Grafana:**
  - **Tempo:** `esspresso.workflow.execution` trace shows a `~3s` `esspresso.workflow.step` (`step.name=initialize-order`, `error=true`) due to exponential backoff retries (`1s + 2s`).
  - **Loki:** Three correlated warnings under the same `traceId`: attempt `1/3` post-insert timeout, followed by attempts `2/3` and `3/3` failing with primary key / duplicate key violation.
  - **Prometheus:** `esspresso_orders_placed_total > esspresso_orders_queued_total + esspresso_orders_cancelled_total`.

---

### Bug 5: WebSocket Subscribe-After-Publish Race & `directAllOrNothing()` Drops (`ws-subscribe-race`)
- **Code:** [`RealtimeEventBroker.java`](src/main/java/space/murugappan/esspresso/realtime/RealtimeEventBroker.java)
- **What Happens:**
  1. `OrderWorkflowService.placeOrder` returns `202 Accepted` while `Schedulers.boundedElastic()` executes the initial workflow immediately — finishing `ORDER_PLACED` and `ORDER_QUEUED` before slower clients complete their WebSocket `subscribe` frame (`FAIL_ZERO_SUBSCRIBER`).
  2. With `ws-subscribe-race: true`, `RealtimeEventBroker` uses `Sinks.many().multicast().directAllOrNothing()` instead of `directBestEffort()` — so if *any* slow/backgrounded WebSocket or SSE subscriber has zero demand, `tryEmitNext` returns `FAIL_OVERFLOW` and drops events for **all** connected clients.
- **What to Look For in Grafana:**
  - **Loki:** `WARN Dropped realtime event on /coffee-ordering/orders/... (FAIL_ZERO_SUBSCRIBER): client not yet subscribed (ws-subscribe-race)` or `Failed to emit realtime event ...: FAIL_OVERFLOW`, linked via `traceId` to the order's `publish-order-placed` / `update-status-queued` spans.

---

## 2. Reference: Frontend / Browser-Only 4 AM Quirks (Not Implemented)

For completeness, these frontend quirks commonly pair with the backend bugs above in Chrome vs. Safari/Firefox incidents:
- **`crypto.randomUUID()` over plain HTTP LAN URLs (`http://192.168.x.x:5173`):** Throws `TypeError` when `window.isSecureContext === false`, while working on `http://localhost:5173`.
- **Strict `Date` parsing in Safari/WebKit:** Non-ISO space-separated timestamps (`"2026-12-14 23:10:00"`) parse in Chrome V8 but return `Invalid Date` in Safari.
- **iOS/Safari Tab Suspension & `bfcache`:** Backgrounded tabs freeze JS timers and drop WebSockets without an immediate `close` frame, then restore stale React state on Back navigation (triggering `409 Conflict` storms on stale Cancel/Accept clicks).
- **CORS Preflight Strictness:** Safari/Firefox enforce stricter preflight `OPTIONS` checks when browser tracing extensions or custom headers (e.g., `traceparent`) are attached to `fetch()`.
