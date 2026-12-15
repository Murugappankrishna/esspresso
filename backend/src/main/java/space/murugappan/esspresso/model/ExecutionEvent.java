package space.murugappan.esspresso.model;

import java.time.Instant;

public record ExecutionEvent(
        long id,
        String orderId,
        String executionId,
        int eventSeq,
        String eventType,
        String subType,
        String name,
        Instant eventTimestamp,
        String detailsJson
) {
}
