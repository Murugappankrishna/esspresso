package space.murugappan.esspresso.model;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.Instant;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record OrderRecord(
        String orderId,
        String attendeeId,
        String eventId,
        OrderStatus status,
        OrderDetails orderDetails,
        String executionArn,
        OrderPhase currentPhase,
        CallbackIds callbackIds,
        String activeCallbackId,
        OrderTimestamps timestamps,
        String cancellationReason,
        String cancelledBy,
        String baristaId,
        Instant createdAt,
        Instant updatedAt
) {
}
