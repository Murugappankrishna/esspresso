package space.murugappan.esspresso.model;

import java.time.Instant;

public record DurableCallback(
        String callbackId,
        String orderId,
        OrderPhase phase,
        CallbackStatus status,
        String payloadJson,
        Instant expiresAt,
        Instant createdAt,
        Instant resolvedAt
) {
}
