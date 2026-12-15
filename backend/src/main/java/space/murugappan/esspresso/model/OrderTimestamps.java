package space.murugappan.esspresso.model;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.Instant;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record OrderTimestamps(
        Instant placed,
        Instant queued,
        Instant accepted,
        Instant completed,
        Instant cancelled
) {
}
