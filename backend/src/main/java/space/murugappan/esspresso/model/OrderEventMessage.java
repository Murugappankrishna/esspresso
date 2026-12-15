package space.murugappan.esspresso.model;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.Instant;
import java.util.Map;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record OrderEventMessage(
        String type,
        String orderId,
        Instant timestamp,
        Map<String, Object> data
) {
}
