package space.murugappan.esspresso.workflow;

import io.micrometer.observation.Observation;
import io.micrometer.observation.ObservationRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import space.murugappan.esspresso.config.EsspressoProperties;
import space.murugappan.esspresso.repository.ExecutionEventRepository;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Supplier;

@Component
public class DurableStepExecutor {

    private static final Logger log = LoggerFactory.getLogger(DurableStepExecutor.class);

    private final ExecutionEventRepository executionEventRepository;
    private final JsonMapper jsonMapper;
    private final EsspressoProperties properties;
    private final ObservationRegistry observationRegistry;

    public DurableStepExecutor(
            ExecutionEventRepository executionEventRepository,
            JsonMapper jsonMapper,
            EsspressoProperties properties,
            ObservationRegistry observationRegistry
    ) {
        this.executionEventRepository = executionEventRepository;
        this.jsonMapper = jsonMapper;
        this.properties = properties;
        this.observationRegistry = observationRegistry;
    }

    public <T> T executeStep(String orderId, String executionId, String stepName, Supplier<T> action) {
        return Observation.createNotStarted("esspresso.workflow.step", observationRegistry)
                .lowCardinalityKeyValue("step.name", stepName)
                .highCardinalityKeyValue("order.id", orderId)
                .observe(() -> {
                    executionEventRepository.appendEvent(
                            orderId,
                            executionId,
                            "StepStarted",
                            "Step",
                            stepName,
                            Instant.now(),
                            "{}"
                    );

                    int maxAttempts = Math.max(1, properties.workflow().maxRetryAttempts());
                    long initialDelayMs = Math.max(1L, properties.workflow().retryInitialDelayMs());
                    double backoffRate = Math.max(1.0, properties.workflow().retryBackoffRate());

                    RuntimeException lastException = null;
                    for (int attempt = 1; attempt <= maxAttempts; attempt++) {
                        try {
                            T result = action.get();
                            Map<String, Object> details = Map.of(
                                    "Result", Map.of("Payload", safeSerialize(result))
                            );
                            executionEventRepository.appendEvent(
                                    orderId,
                                    executionId,
                                    "StepSucceeded",
                                    "Step",
                                    stepName,
                                    Instant.now(),
                                    jsonMapper.writeValueAsString(details)
                            );
                            return result;
                        } catch (RuntimeException ex) {
                            lastException = ex;
                            log.warn("Step '{}' for order {} failed on attempt {}/{}: {}",
                                    stepName, orderId, attempt, maxAttempts, ex.getMessage());

                            if (attempt < maxAttempts) {
                                long delayMs = Math.round(initialDelayMs * Math.pow(backoffRate, attempt - 1));
                                try {
                                    Thread.sleep(delayMs);
                                } catch (InterruptedException ie) {
                                    Thread.currentThread().interrupt();
                                    break;
                                }
                            }
                        }
                    }

                    String errorMsg = lastException != null && lastException.getMessage() != null
                            ? lastException.getMessage()
                            : "Step execution failed";
                    executionEventRepository.appendEvent(
                            orderId,
                            executionId,
                            "StepFailed",
                            "Step",
                            stepName,
                            Instant.now(),
                            jsonMapper.writeValueAsString(Map.of("Error", errorMsg))
                    );
                    throw lastException != null ? lastException : new IllegalStateException(errorMsg);
                });
    }

    public void executeStepVoid(String orderId, String executionId, String stepName, Runnable action) {
        executeStep(orderId, executionId, stepName, () -> {
            action.run();
            return Map.of("ok", true);
        });
    }

    public void recordExecutionStarted(String orderId, String executionId, Object inputPayload) {
        Map<String, Object> details = Map.of(
                "Input", Map.of("Payload", safeSerialize(inputPayload))
        );
        executionEventRepository.appendEvent(
                orderId,
                executionId,
                "ExecutionStarted",
                "Execution",
                "coffee-orders",
                Instant.now(),
                jsonMapper.writeValueAsString(details)
        );
    }

    public void recordExecutionSucceeded(String orderId, String executionId, Object resultPayload) {
        Map<String, Object> details = Map.of(
                "Result", Map.of("Payload", safeSerialize(resultPayload))
        );
        executionEventRepository.appendEvent(
                orderId,
                executionId,
                "ExecutionSucceeded",
                "Execution",
                "coffee-orders",
                Instant.now(),
                jsonMapper.writeValueAsString(details)
        );
    }

    public void recordContextStarted(String orderId, String executionId, String contextName, String subType) {
        executionEventRepository.appendEvent(
                orderId,
                executionId,
                "ContextStarted",
                subType,
                contextName,
                Instant.now(),
                "{}"
        );
    }

    public void recordContextSucceeded(
            String orderId,
            String executionId,
            String contextName,
            String subType,
            Object resultPayload
    ) {
        Map<String, Object> details = Map.of(
                "Result", Map.of("Payload", safeSerialize(resultPayload))
        );
        executionEventRepository.appendEvent(
                orderId,
                executionId,
                "ContextSucceeded",
                subType,
                contextName,
                Instant.now(),
                jsonMapper.writeValueAsString(details)
        );
    }

    public void recordCallbackStarted(
            String orderId,
            String executionId,
            String callbackName,
            String callbackId,
            long timeoutSeconds
    ) {
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("CallbackId", callbackId);
        details.put("Timeout", timeoutSeconds);
        executionEventRepository.appendEvent(
                orderId,
                executionId,
                "CallbackStarted",
                "Callback",
                callbackName,
                Instant.now(),
                jsonMapper.writeValueAsString(details)
        );
    }

    public void recordCallbackSucceeded(
            String orderId,
            String executionId,
            String callbackName,
            String callbackId,
            String payloadJson
    ) {
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("CallbackId", callbackId);
        details.put("Result", Map.of("Payload", payloadJson != null ? payloadJson : "{}"));
        executionEventRepository.appendEvent(
                orderId,
                executionId,
                "CallbackSucceeded",
                "Callback",
                callbackName,
                Instant.now(),
                jsonMapper.writeValueAsString(details)
        );
    }

    public void recordCallbackFailed(
            String orderId,
            String executionId,
            String callbackName,
            String callbackId,
            String errorMessage
    ) {
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("CallbackId", callbackId);
        details.put("Error", errorMessage != null ? errorMessage : "Callback failed");
        executionEventRepository.appendEvent(
                orderId,
                executionId,
                "CallbackFailed",
                "Callback",
                callbackName,
                Instant.now(),
                jsonMapper.writeValueAsString(details)
        );
    }

    private String safeSerialize(Object value) {
        if (value == null) {
            return "null";
        }
        if (value instanceof String s) {
            return s;
        }
        return jsonMapper.writeValueAsString(value);
    }
}
