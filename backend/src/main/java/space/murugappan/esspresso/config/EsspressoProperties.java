package space.murugappan.esspresso.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.List;

@ConfigurationProperties(prefix = "esspresso")
public record EsspressoProperties(
        Workflow workflow,
        DefaultEvent defaultEvent,
        Websocket websocket,
        Cors cors,
        Bugs bugs
) {
    public EsspressoProperties {
        if (workflow == null) {
            workflow = new Workflow(120, 120, 1000, 3, 1000, 2.0);
        }
        if (defaultEvent == null) {
            defaultEvent = new DefaultEvent(true, "coffee-shop", "Coffee Shop", true, 3);
        }
        if (websocket == null) {
            websocket = new Websocket(30);
        }
        if (cors == null) {
            cors = new Cors(List.of("*"));
        }
        if (bugs == null) {
            bugs = new Bugs(false, false, false, false, false, false);
        }
    }

    public record Workflow(
            long acceptanceTimeoutSeconds,
            long completionTimeoutSeconds,
            long timeoutCheckIntervalMs,
            int maxRetryAttempts,
            long retryInitialDelayMs,
            double retryBackoffRate
    ) {
    }

    public record DefaultEvent(
            boolean seedEnabled,
            String eventId,
            String eventName,
            boolean storeOpen,
            int maxOrdersPerAttendee
    ) {
    }

    public record Websocket(
            long heartbeatIntervalSeconds
    ) {
    }

    public record Cors(
            List<String> allowedOrigins
    ) {
    }

    public record Bugs(
            boolean enabled,
            boolean staleCacheHeaders,
            boolean toctouDailyLimit,
            boolean nonTransactionalSplit,
            boolean nonIdempotentRetry,
            boolean wsSubscribeRace
    ) {
    }
}
