from __future__ import annotations

from strands import tool

DEBUGGER_SKILLS: dict[str, str] = {
    "spring-debugger": """# Plugin Skill: spring-debugger (Spring Boot 4.2 / Java 21 / WebFlux / JDBC)
- Architecture: Spring Boot 4.2.0 WebFlux (Netty :8080), `JdbcClient` + PostgreSQL, Jackson 3 (`tools.jackson.databind.json.JsonMapper`).
- Common Esspresso Backend Pitfalls & Feature Flags (`backend/src/main/resources/application.yaml` -> `esspresso.bugs.*`):
  1. `stale-cache-headers`: `WebConfig.staleCacheHeaderWebFilter()` adds `Cache-Control: public, max-age=30` to `GET /orders/**` and `GET /config/**`, causing stale reads right after `POST /barista/accept/{id}` or `POST /orders`. Fix: return `Cache-Control: no-store` for mutable order/config endpoints (or roll back `esspresso.bugs.stale-cache-headers: false`).
  2. `toctou-daily-limit`: Unsynchronized check-then-insert on `maxOrdersPerAttendee` allows concurrent requests to exceed limit. Fix: row-level lock / atomic SQL constraint / transaction isolation.
  3. `non-transactional-split`: Order update and callback/event insert executed outside a single `@Transactional` boundary. Fix: wrap in `@Transactional`.
  4. `non-idempotent-retry`: Retrying a step duplicates side effects instead of checking idempotency / existing state.
  5. `ws-subscribe-race`: Client misses initial event between HTTP response and WebSocket subscription.
- Patch Guidelines:
  - Keep unified diffs minimal, idiomatic Java 21, and preserve existing Spring Boot 4.2 imports.
  - Verification command: `mvn -f backend/pom.xml test` (or `-Dtest=<TestClass>`).
""",
    "react-debugger": """# Plugin Skill: react-debugger (React 19 / TypeScript / Vite 6 / Tailwind v4)
- Architecture: React 19 + TypeScript in `frontend/src/`, views in `frontend/src/views/` (`AttendeeView.tsx`, `BaristaView.tsx`), components in `frontend/src/components/`, API client in `frontend/src/api/`.
- Common Esspresso Frontend Pitfalls:
  1. Render-phase state updates: Calling `showToast(...)` or `setState` directly inside a component render or inside another state updater causes `Cannot update a component (ToastProvider) while rendering (BaristaView)`. Fix: move side effects into `useEffect` or event handlers.
  2. Stale GET caching: `fetch` calls to `/orders` or `/orders/{id}` should use `cache: 'no-store'` (and/or disable action buttons with local loading state while `POST /barista/accept/{id}` is in-flight).
  3. Duplicate submissions: Track `busyOrderIds` / `isSubmitting` in `BaristaOrderCard.tsx` so rapid clicks cannot dispatch duplicate `POST` calls.
- Patch Guidelines:
  - Keep TypeScript strictly typed (no `any`).
  - Verification command: `npm --prefix frontend run build`.
""",
    "observability-debugger": """# Plugin Skill: observability-debugger (OpenTelemetry / Grafana OTEL-LGTM)
- Stack: `spring-boot-starter-opentelemetry` + `opentelemetry-logback-appender-1.0` exporting OTLP HTTP to `http://localhost:4318` (Grafana OTEL-LGTM: Loki `loki`, Tempo `tempo`, Prometheus `prometheus`).
- Key files: `backend/src/main/java/space/murugappan/esspresso/config/OpenTelemetryConfig.java`, `backend/src/main/resources/logback-spring.xml`, `backend/src/main/resources/application.yaml`.
- Patch Guidelines:
  - Ensure spans include `order.id` / `event.id` attributes and Logback uses `<mdcAttributesIncluded>*</mdcAttributesIncluded>` (never deprecated `captureMdcAttributes`).
  - Verification command: `mvn -f backend/pom.xml -Dtest=EsspressoApplicationTests test`.
""",
}


@tool
def list_debugger_skills() -> str:
    """List available debugger plugin skills that can be loaded for targeted repair guidance."""
    return "\n".join(
        f"- {name}: {content.splitlines()[0].lstrip('# ').strip()}"
        for name, content in DEBUGGER_SKILLS.items()
    )


@tool
def load_debugger_skill(skill_name: str) -> str:
    """Load a domain-specific debugger plugin skill (e.g. 'spring-debugger', 'react-debugger', 'observability-debugger').

    Args:
        skill_name: Name of the debugger skill to load.
    """
    key = skill_name.strip().lower()
    if key not in DEBUGGER_SKILLS:
        available = ", ".join(sorted(DEBUGGER_SKILLS))
        return f"Unknown skill '{skill_name}'. Available skills: {available}"
    return DEBUGGER_SKILLS[key]
