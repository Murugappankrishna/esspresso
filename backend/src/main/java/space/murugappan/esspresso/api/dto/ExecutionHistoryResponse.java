package space.murugappan.esspresso.api.dto;

import java.util.Map;

public record ExecutionHistoryResponse(
        String executionArn,
        Map<String, Object> history
) {
}
