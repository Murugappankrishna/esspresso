# Spring Esspresso

A Spring Boot 4.2 (Java 21, WebFlux, JDBC, Jackson 3) and React 19 (TypeScript, Vite, Tailwind CSS v4) port of the AWS Serverlesspresso coffee ordering system. It replaces AWS managed serverless primitives (API Gateway, Durable Lambda, DynamoDB, EventBridge, and AppSync Events) with a self-contained reactive Spring Boot backend backed by PostgreSQL and a modern React + TypeScript frontend.

---

## Monorepo Structure

```text
esspresso/
├── backend/              # Spring Boot 4.2 backend (WebFlux, JDBC, OpenTelemetry)
├── frontend/             # React 19 + TypeScript + Vite + Tailwind CSS v4 app
├── debug-agent/          # Standalone zero-LLM React QA context_collector side panel
├── compose.yaml          # Shared infrastructure (PostgreSQL + Grafana OTEL-LGTM)
├── PRODUCTION_BUGS.md    # 4 AM production bugs catalog & reproduction guide
└── .agents/              # Workspace agent plugins (Grafana MCP)
```

---

## Architecture & AWS-to-Spring Boot Mapping

| AWS Serverless Component | Spring Esspresso Equivalent | Details |
| :--- | :--- | :--- |
| **Amazon API Gateway** | **Spring WebFlux Controllers** | Reactive REST endpoints (`OrderController`, `ConfigController`, `ExecutionHistoryController`, `SseEventsController`) running on Netty with `Schedulers.boundedElastic()` for JDBC calls and global CORS via `CorsWebFilter` (`WebConfig`). |
| **AWS Lambda (Durable Execution)** | **DB-Backed Workflow & Callback Engine** | `OrderWorkflowService`, `DurableStepExecutor`, and `CallbackTimeoutScheduler` implement durable steps with exponential backoff retries (`max-retry-attempts: 3`) and database-persisted callbacks (`durable_callbacks` table) with atomic resolution and 120s timeout sweeping. |
| **Amazon DynamoDB** | **PostgreSQL (Spring JDBC)** | Four relational tables defined in `backend/src/main/resources/schema.sql`: `event_config`, `orders`, `durable_callbacks`, and `execution_events`, auto-started in dev via `spring-boot-docker-compose` and root `compose.yaml` (`spring.docker.compose.file: ../compose.yaml`). |
| **Amazon EventBridge + AppSync Events** | **Reactor `Sinks` Broker (`/ws/events`, `/events/stream`)** | `RealtimeEventBroker` multicasts JSON events over a Reactor `Sinks.Many` bus to WebSocket subscribers (`RealtimeEventsWebSocketHandler` at `/ws/events` and `/event/realtime`) and SSE consumers (`/events/stream`). |
| **Durable Execution History API** | **`execution_events` Table + `ExecutionHistoryService`** | Every execution start/success, parallel validation context, durable step, and callback lifecycle event is persisted sequentially in `execution_events` and rendered in the Barista Dashboard execution history modal. |
| **Frontend (AppSync Client)** | **React 19 + TypeScript Frontend (Native WebSocket Client)** | Built in `frontend/` with Vite, React Router v7, Tailwind CSS v4, and Lucide icons, connecting directly to `VITE_API_BASE_URL` and `VITE_WS_URL` (`ws://localhost:8080/ws/events`) with exponential backoff reconnection and automatic re-subscription. |

---

## Prerequisites

- **Java 21+**
- **Maven 3.9+** (or the included `./mvnw` wrapper)
- **Docker** (used automatically by `spring-boot-docker-compose` to start PostgreSQL and OTEL-LGTM from root `compose.yaml`, or manually via `docker compose up -d`)
- **Node.js 20+** and **npm** (for the React + TypeScript frontend)

---

## Running the Backend

1. Ensure Docker is running. You can either let Spring Boot's Docker Compose integration automatically start the services defined in root `compose.yaml` (configured via `spring.docker.compose.file: ../compose.yaml` in `backend/src/main/resources/application.yaml`), or start them manually from the repo root with `docker compose up -d`.
2. Start the Spring Boot application from `backend/`:

```bash
cd backend && ./mvnw spring-boot:run
# or, if Maven is installed globally:
cd backend && mvn spring-boot:run
```

On startup:
- `backend/src/main/resources/schema.sql` initializes the `event_config`, `orders`, `durable_callbacks`, and `execution_events` tables.
- `EventConfigSeeder` automatically seeds the default `coffee-shop` event (`eventId: coffee-shop`, `eventName: Coffee Shop`, `storeOpen: true`, `maxOrdersPerAttendee: 3`).
- `CallbackTimeoutScheduler` sweeps expired pending callbacks every `1000ms` (default acceptance and completion timeouts: `120s`).
- The server listens on **`http://localhost:8080`**.

---

## Running the React Frontend

1. Navigate to `frontend/` and start the development server:

```bash
cd frontend && npm install && npm run dev
```

Optionally copy `frontend/.env.example` to `frontend/.env` first if you want to customize endpoints (defaults already point to `http://localhost:8080`, `ws://localhost:8080/ws/events`, and `coffee-shop`).

2. Open the application in your browser (Vite default port `http://localhost:5173`):
   - **Attendee UI:** [`http://localhost:5173/attendee`](http://localhost:5173/attendee) (also the default `/` redirect) — craft customized coffee orders, track live 4-stage order progress (`Placed` → `Queued` → `Preparing` → `Ready`), cancel pending/queued orders, and view expandable order history with daily limit tracking.
   - **Barista UI:** [`http://localhost:5173/barista`](http://localhost:5173/barista) — open/close the store, accept/complete/cancel queued orders in real time across multiple baristas, filter by ID/drink/size/status, monitor live queue stats, and inspect durable execution history timelines (`Timeline View` + `Raw JSON`).

### Frontend Environment Variables (`frontend/.env.example`)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | `http://localhost:8080` | Base URL for the Spring Boot REST API |
| `VITE_WS_URL` | `ws://localhost:8080/ws/events` | WebSocket URL for real-time order and store updates |
| `VITE_EVENT_ID` | `coffee-shop` | Default event ID seeded by the Spring Boot backend |

To run a production type-check and bundle build:

```bash
cd frontend
npm run build
```

---

## REST API Reference

Base URL: `http://localhost:8080`

### Orders

| Method | Path | Description | Request / Query Params | Response |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/orders` | Place a new coffee order and start the async durable workflow | JSON body: `{ orderId?, attendeeId, eventId, orderDetails: { drinkType, size, customizations? }, timestamp? }` | `202 Accepted` `{ orderId, status: "PENDING", message }` |
| `GET` | `/orders` | List orders with optional filtering | Query: `eventId`, `status` (comma-separated, e.g. `QUEUED,ACCEPTED`), `limit` (default `100`, max `500`) | `200 OK` `{ orders: OrderRecord[], count }` |
| `GET` | `/orders/{orderId}` | Fetch a single order by ID | Path: `orderId` | `200 OK` `OrderRecord` |
| `GET` | `/orders/count` | Count today's (UTC) completed orders for an attendee | Query: `attendeeId` (required), `eventId` (required) | `200 OK` `{ count }` |
| `POST` | `/orders/{orderId}/cancel` | Cancel an order waiting for acceptance or completion | Path: `orderId`; JSON body: `{ reason?, cancelledBy? }` (`"attendee" \| "barista" \| "system"`) | `200 OK` `{ success: true, message }` |
| `POST` | `/barista/accept/{orderId}` | Barista accepts a `QUEUED` order | Path: `orderId`; JSON body: `{ baristaId? }` | `200 OK` `{ success: true, message }` |
| `POST` | `/barista/complete/{orderId}` | Barista completes an `ACCEPTED` order | Path: `orderId`; JSON body: `{ baristaId? }` | `200 OK` `{ success: true, message }` |

### Event Configuration, Store Status & Execution History

| Method | Path | Description | Request / Query Params | Response |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/config/{eventId}` | Retrieve event configuration and store open/closed status | Path: `eventId` | `200 OK` `EventConfig` |
| `PUT` | `/config/{eventId}` | Create or update event configuration | Path: `eventId`; JSON body: `{ eventName?, storeOpen?, openingTime?, closingTime?, maxOrdersPerAttendee? }` | `200 OK` `EventConfig` |
| `POST` | `/store/status` | Open or close the store and broadcast `STORE_STATUS_CHANGED` | JSON body: `{ eventId, storeOpen }` | `200 OK` `{ success: true, message }` |
| `GET` | `/execution/history` | Retrieve durable execution timeline for an order | Query: `orderId` (or `executionArn`) | `200 OK` `{ executionArn, history: { Events: [...] } }` |
| `GET` | `/execution/history/{executionArn}` | Retrieve durable execution timeline by execution ARN | Path: `executionArn`; optional Query: `orderId` | `200 OK` `{ executionArn, history: { Events: [...] } }` |

### Error Response Format

Errors return structured JSON matching `ApiErrorResponse`:

```json
{
  "error": {
    "code": "INVALID_REQUEST",
    "message": "Description of the error",
    "details": {}
  },
  "requestId": "req-123",
  "timestamp": "2026-12-14T17:00:00Z"
}
```

---

## Real-Time WebSocket Protocol (`/ws/events`)

WebSocket endpoints exposed by `WebConfig`:
- `ws://localhost:8080/ws/events` (primary)
- `ws://localhost:8080/event/realtime` (alias)

No authentication headers or subprotocols are required. Messages use a lightweight JSON protocol:

### Client → Server Messages

- **Initialize connection** (starts server keep-alive heartbeat every `30s`):
  ```json
  { "type": "connection_init" }
  ```
- **Heartbeat ping**:
  ```json
  { "type": "ping" }
  ```
- **Subscribe to a channel**:
  ```json
  { "type": "subscribe", "id": "sub-1", "channel": "/coffee-ordering/barista/queue" }
  ```
- **Unsubscribe from a channel**:
  ```json
  { "type": "unsubscribe", "id": "sub-1" }
  ```

### Server → Client Messages

- **Connection acknowledged**: `{ "type": "connection_ack" }`
- **Keep-alive**: `{ "type": "ka" }`
- **Subscription confirmed**: `{ "type": "subscribe_success", "id": "sub-1" }`
- **Unsubscription confirmed**: `{ "type": "unsubscribe_success", "id": "sub-1" }`
- **Channel event data** (`event` is a JSON-encoded string payload):
  ```json
  { "type": "data", "id": "sub-1", "event": "{\"type\":\"ORDER_QUEUED\",...}" }
  ```
- **Subscription / protocol errors**: `{ "type": "subscribe_error", ... }` or `{ "type": "error", ... }`

### Channels & Event Types

| Channel | Event Types | Published By |
| :--- | :--- | :--- |
| `/coffee-ordering/orders/{orderId}` | `ORDER_PLACED`, `ORDER_QUEUED`, `ORDER_ACCEPTED`, `ORDER_COMPLETED`, `ORDER_CANCELLED` | `OrderWorkflowService` |
| `/coffee-ordering/attendee/{attendeeId}` | `ORDER_PLACED`, `ORDER_QUEUED`, `ORDER_ACCEPTED`, `ORDER_COMPLETED`, `ORDER_CANCELLED` | `OrderWorkflowService` |
| `/coffee-ordering/barista/queue` | `ORDER_QUEUED` | `OrderWorkflowService` |
| `/coffee-ordering/store/{eventId}` | `STORE_STATUS_CHANGED` | `StoreConfigService` |

---

## Server-Sent Events (SSE) Stream (`/events/stream`)

For lightweight HTTP streaming clients (e.g., `curl` or `EventSource`) without a WebSocket client:

- **Endpoint:** `GET /events/stream`
- **Query Parameters:** `channel` (e.g. `/coffee-ordering/barista/queue` or `/coffee-ordering/store/coffee-shop`)
- **Media Type:** `text/event-stream`

Example:

```bash
curl -N "http://localhost:8080/events/stream?channel=/coffee-ordering/barista/queue"
```

---

## Actuator & Prometheus Metrics

Spring Boot Actuator exposes `health`, `info`, `metrics`, and `prometheus` endpoints (`management.endpoints.web.exposure.include` in `backend/src/main/resources/application.yaml`):

- **Health:** `GET http://localhost:8080/actuator/health`
- **Info:** `GET http://localhost:8080/actuator/info`
- **Metrics Index:** `GET http://localhost:8080/actuator/metrics`
- **Prometheus Scrape Endpoint:** `GET http://localhost:8080/actuator/prometheus`

### Custom Application Counters (`OrderWorkflowService`)

| Metric Name | Prometheus Counter | Description |
| :--- | :--- | :--- |
| `esspresso.orders.placed` | `esspresso_orders_placed_total` | Total orders initialized in workflow |
| `esspresso.orders.queued` | `esspresso_orders_queued_total` | Total orders validated and queued for baristas |
| `esspresso.orders.accepted` | `esspresso_orders_accepted_total` | Total orders accepted by a barista |
| `esspresso.orders.completed` | `esspresso_orders_completed_total` | Total orders marked completed |
| `esspresso.orders.cancelled` | `esspresso_orders_cancelled_total` | Total orders cancelled (by attendee, barista, or system) |
| `esspresso.orders.timed_out` | `esspresso_orders_timed_out_total` | Total acceptance/completion callbacks that timed out |

---

## Observability with Grafana OTEL-LGTM

`compose.yaml` includes `grafana/otel-lgtm:latest` (Grafana + Loki + Tempo + Prometheus/Mimir + OpenTelemetry Collector) alongside PostgreSQL:

| Port | Purpose |
| :--- | :--- |
| `3000` | Grafana UI (`http://localhost:3000`) |
| `4317` | OTLP gRPC receiver |
| `4318` | OTLP HTTP receiver |

### Auto-Wiring & Telemetry Pipeline

- **Docker Compose Integration:** `spring-boot-docker-compose` automatically starts `otel-lgtm` from root `compose.yaml` (via `spring.docker.compose.file: ../compose.yaml` in `backend/src/main/resources/application.yaml`, or `docker compose up -d` from the repo root) and wires OTLP traces, metrics, and logs endpoints via Spring Boot `ConnectionDetails` (falling back to `http://localhost:4318` when running standalone).
- **OpenTelemetry SDK & Micrometer Bridge:** `spring-boot-starter-opentelemetry` configures the OpenTelemetry SDK, Micrometer OTel tracing bridge (`management.tracing.sampling.probability: 1.0`, `spring.reactor.context-propagation: auto`), OTLP metrics export (`management.otlp.metrics.export.step: 10s`), and resource attributes (`service.name: esspresso`, `service.namespace: coffee-ordering`, `deployment.environment: local`).
- **Logback OTLP Appender:** `backend/src/main/resources/logback-spring.xml` attaches `io.opentelemetry.instrumentation.logback.appender.v1_0.OpenTelemetryAppender` (`OTEL`), and `OpenTelemetryConfig` installs Spring Boot's auto-configured `OpenTelemetry` instance into Logback so structured logs with `traceId` / `spanId` and MDC attributes ship over OTLP to Loki.
- **Workflow Step Observations:** `DurableStepExecutor` instruments every durable workflow step with Micrometer `Observation` (`esspresso.workflow.step`, tagged with `step.name` and `order.id`), and `OrderWorkflowService` propagates observation context across `Schedulers.boundedElastic()` and parallel `CompletableFuture` validation steps.

### Exploring Telemetry in Grafana

1. Start the backend (`cd backend && ./mvnw spring-boot:run`) and place/accept/complete an order.
2. Open Grafana at [`http://localhost:3000`](http://localhost:3000) and go to **Explore**:
   - **Tempo (Traces):** Search for service `esspresso` to inspect end-to-end order traces, `esspresso.workflow.execution`, and child `esspresso.workflow.step` spans (`generate-timestamp`, `initialize-order`, `fetch-event-config`, `fetch-attendee-orders`, `publish-order-placed`, `update-status-queued`, `update-status-accepted`, `update-status-completed`).
   - **Loki (Logs):** Query `{service_name="esspresso"}` to view trace-correlated application logs and jump directly from log entries to Tempo spans.
   - **Prometheus / Mimir (Metrics):** Query `esspresso_orders_placed_total`, `esspresso_orders_queued_total`, `esspresso_orders_accepted_total`, `esspresso_orders_completed_total`, `esspresso_orders_cancelled_total`, `esspresso_orders_timed_out_total`, and workflow step duration histograms (`esspresso_workflow_step_seconds_count`, `esspresso_workflow_step_seconds_sum`, `esspresso_workflow_step_seconds_max`).
