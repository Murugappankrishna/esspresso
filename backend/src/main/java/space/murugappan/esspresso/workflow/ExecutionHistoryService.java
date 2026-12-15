package space.murugappan.esspresso.workflow;

import org.springframework.stereotype.Service;
import space.murugappan.esspresso.api.dto.ExecutionHistoryResponse;
import space.murugappan.esspresso.api.exception.InvalidRequestException;
import space.murugappan.esspresso.api.exception.ResourceNotFoundException;
import space.murugappan.esspresso.model.ExecutionEvent;
import space.murugappan.esspresso.repository.ExecutionEventRepository;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Service
public class ExecutionHistoryService {

    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};

    private final ExecutionEventRepository executionEventRepository;
    private final JsonMapper jsonMapper;

    public ExecutionHistoryService(
            ExecutionEventRepository executionEventRepository,
            JsonMapper jsonMapper
    ) {
        this.executionEventRepository = executionEventRepository;
        this.jsonMapper = jsonMapper;
    }

    public ExecutionHistoryResponse getExecutionHistory(String orderId, String executionArn) {
        String cleanOrderId = orderId != null && !orderId.isBlank() ? orderId.trim() : null;
        String cleanExecArn = executionArn != null && !executionArn.isBlank() && !"_".equals(executionArn.trim())
                ? executionArn.trim()
                : null;

        if (cleanOrderId == null && cleanExecArn == null) {
            throw new InvalidRequestException("Missing executionArn path parameter or orderId query parameter");
        }

        List<ExecutionEvent> rawEvents = cleanExecArn != null
                ? executionEventRepository.findByExecutionId(cleanExecArn)
                : executionEventRepository.findByOrderId(cleanOrderId);

        if (rawEvents.isEmpty() && cleanOrderId != null) {
            rawEvents = executionEventRepository.findByOrderId(cleanOrderId);
        }

        if (rawEvents.isEmpty()) {
            throw new ResourceNotFoundException("Execution not found for "
                    + (cleanOrderId != null ? "orderId " + cleanOrderId : "executionArn " + cleanExecArn));
        }

        String resolvedExecutionArn = rawEvents.getFirst().executionId();
        List<Map<String, Object>> mappedEvents = rawEvents.stream()
                .map(this::toTimelineEvent)
                .toList();

        return new ExecutionHistoryResponse(resolvedExecutionArn, Map.of("Events", mappedEvents));
    }

    private Map<String, Object> toTimelineEvent(ExecutionEvent event) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("EventId", event.eventSeq());
        item.put("EventType", event.eventType());
        if (event.subType() != null) {
            item.put("SubType", event.subType());
        }
        if (event.name() != null) {
            item.put("Name", event.name());
        }
        item.put("EventTimestamp", event.eventTimestamp().toString());

        Map<String, Object> parsedDetails = parseDetails(event.detailsJson());
        item.put(event.eventType() + "Details", parsedDetails);
        return item;
    }

    private Map<String, Object> parseDetails(String detailsJson) {
        if (detailsJson == null || detailsJson.isBlank()) {
            return Map.of();
        }
        try {
            return jsonMapper.readValue(detailsJson, MAP_TYPE);
        } catch (Exception e) {
            return Map.of("raw", detailsJson);
        }
    }
}
