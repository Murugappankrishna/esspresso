package space.murugappan.esspresso.model;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.Instant;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record EventConfig(
        String eventId,
        String eventName,
        boolean storeOpen,
        String openingTime,
        String closingTime,
        int maxOrdersPerAttendee,
        Instant createdAt,
        Instant updatedAt
) {
}
