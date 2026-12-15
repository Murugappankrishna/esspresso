package space.murugappan.esspresso.workflow;

import io.micrometer.context.ContextSnapshot;
import io.micrometer.context.ContextSnapshotFactory;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.observation.Observation;
import io.micrometer.observation.ObservationRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import reactor.core.scheduler.Schedulers;
import space.murugappan.esspresso.api.dto.PlaceOrderRequest;
import space.murugappan.esspresso.api.dto.PlaceOrderResponse;
import space.murugappan.esspresso.api.exception.InvalidOrderStateException;
import space.murugappan.esspresso.api.exception.InvalidRequestException;
import space.murugappan.esspresso.api.exception.ResourceNotFoundException;
import space.murugappan.esspresso.config.EsspressoProperties;
import space.murugappan.esspresso.model.CallbackAction;
import space.murugappan.esspresso.model.CallbackStatus;
import space.murugappan.esspresso.model.DurableCallback;
import space.murugappan.esspresso.model.EventConfig;
import space.murugappan.esspresso.model.OrderEventMessage;
import space.murugappan.esspresso.model.OrderPhase;
import space.murugappan.esspresso.model.OrderRecord;
import space.murugappan.esspresso.model.OrderStatus;
import space.murugappan.esspresso.model.OrderTimestamps;
import space.murugappan.esspresso.realtime.RealtimeEventBroker;
import space.murugappan.esspresso.repository.DurableCallbackRepository;
import space.murugappan.esspresso.repository.EventConfigRepository;
import space.murugappan.esspresso.repository.OrderRepository;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;

@Service
public class OrderWorkflowService {

    private static final Logger log = LoggerFactory.getLogger(OrderWorkflowService.class);
    private static final ContextSnapshotFactory CONTEXT_SNAPSHOT_FACTORY = ContextSnapshotFactory.builder().build();

    public static final String ACCEPTANCE_TIMEOUT_REASON = "Acceptance timeout - no barista accepted within 2 minutes";
    public static final String COMPLETION_TIMEOUT_REASON = "Completion timeout - order not completed within 2 minutes";
    public static final String DEFAULT_USER_CANCEL_REASON = "Order cancelled";

    private final OrderRepository orderRepository;
    private final EventConfigRepository eventConfigRepository;
    private final DurableCallbackRepository durableCallbackRepository;
    private final DurableStepExecutor stepExecutor;
    private final RealtimeEventBroker eventBroker;
    private final EsspressoProperties properties;
    private final JsonMapper jsonMapper;
    private final ObservationRegistry observationRegistry;

    private final Counter placedCounter;
    private final Counter queuedCounter;
    private final Counter acceptedCounter;
    private final Counter completedCounter;
    private final Counter cancelledCounter;
    private final Counter timedOutCounter;

    private final AtomicInteger orderInitSequence = new AtomicInteger();
    private final AtomicInteger acceptSequence = new AtomicInteger();

    public OrderWorkflowService(
            OrderRepository orderRepository,
            EventConfigRepository eventConfigRepository,
            DurableCallbackRepository durableCallbackRepository,
            DurableStepExecutor stepExecutor,
            RealtimeEventBroker eventBroker,
            EsspressoProperties properties,
            JsonMapper jsonMapper,
            MeterRegistry meterRegistry,
            ObservationRegistry observationRegistry
    ) {
        this.orderRepository = orderRepository;
        this.eventConfigRepository = eventConfigRepository;
        this.durableCallbackRepository = durableCallbackRepository;
        this.stepExecutor = stepExecutor;
        this.eventBroker = eventBroker;
        this.properties = properties;
        this.jsonMapper = jsonMapper;
        this.observationRegistry = observationRegistry;

        this.placedCounter = meterRegistry.counter("esspresso.orders.placed");
        this.queuedCounter = meterRegistry.counter("esspresso.orders.queued");
        this.acceptedCounter = meterRegistry.counter("esspresso.orders.accepted");
        this.completedCounter = meterRegistry.counter("esspresso.orders.completed");
        this.cancelledCounter = meterRegistry.counter("esspresso.orders.cancelled");
        this.timedOutCounter = meterRegistry.counter("esspresso.orders.timed_out");
    }

    public PlaceOrderResponse placeOrder(PlaceOrderRequest request) {
        validatePlaceOrderRequest(request);

        String orderId = (request.orderId() != null && !request.orderId().isBlank())
                ? request.orderId()
                : UUID.randomUUID().toString();
        String executionArn = "urn:esspresso:execution:" + orderId;

        ContextSnapshot contextSnapshot = CONTEXT_SNAPSHOT_FACTORY.captureAll();
        Schedulers.boundedElastic().schedule(contextSnapshot.wrap(() -> {
            try {
                executeInitialWorkflow(orderId, executionArn, request);
            } catch (Exception ex) {
                log.error("Fatal error executing initial workflow for order {}: {}", orderId, ex.getMessage(), ex);
            }
        }));

        return new PlaceOrderResponse(orderId, OrderStatus.PENDING, "Order placed successfully");
    }

    void executeInitialWorkflow(String orderId, String executionArn, PlaceOrderRequest request) {
        Observation.createNotStarted("esspresso.workflow.execution", observationRegistry)
                .lowCardinalityKeyValue("event.id", request.eventId())
                .highCardinalityKeyValue("order.id", orderId)
                .observe(() -> {
                    Map<String, Object> inputPayload = new LinkedHashMap<>();
                    inputPayload.put("orderId", orderId);
                    inputPayload.put("attendeeId", request.attendeeId());
                    inputPayload.put("eventId", request.eventId());
                    inputPayload.put("orderDetails", request.orderDetails());
                    inputPayload.put("timestamp", request.timestamp() != null ? request.timestamp() : Instant.now().toString());
                    stepExecutor.recordExecutionStarted(orderId, executionArn, inputPayload);

                    Instant workflowTimestamp = stepExecutor.executeStep(orderId, executionArn, "generate-timestamp", Instant::now);

                    OrderRecord orderData = stepExecutor.executeStep(orderId, executionArn, "initialize-order", () -> {
                        Optional<OrderRecord> existingRecord = orderRepository.findById(orderId);
                        if (existingRecord.isPresent()) {
                            log.info("Order {} already initialized during previous attempt; reusing existing record", orderId);
                            return existingRecord.get();
                        }
                        OrderRecord record = new OrderRecord(
                                orderId,
                                request.attendeeId(),
                                request.eventId(),
                                OrderStatus.PENDING,
                                request.orderDetails(),
                                executionArn,
                                null,
                                null,
                                null,
                                new OrderTimestamps(workflowTimestamp, null, null, null, null),
                                null,
                                null,
                                null,
                                workflowTimestamp,
                                workflowTimestamp
                        );
                        try {
                            orderRepository.insert(record);
                            placedCounter.increment();
                        } catch (org.springframework.dao.DuplicateKeyException ex) {
                            log.info("Duplicate key during order {} insert; fetching existing record", orderId);
                            return orderRepository.findById(orderId).orElseThrow(() -> ex);
                        }
                        if (properties.bugs().enabled() && properties.bugs().nonIdempotentRetry()
                                && (orderInitSequence.incrementAndGet() % 5 == 0
                                || "cortado".equalsIgnoreCase(request.orderDetails().drinkType()))) {
                            throw new IllegalStateException(
                                    "Simulated post-insert audit timeout (non-idempotent-retry)");
                        }
                        return record;
                    });

                    // Parallel validation data fetch
                    stepExecutor.recordContextStarted(orderId, executionArn, "parallel-validation", "Parallel");
                    ContextSnapshot parallelSnapshot = CONTEXT_SNAPSHOT_FACTORY.captureAll();
                    CompletableFuture<Optional<EventConfig>> configFuture = CompletableFuture.supplyAsync(() -> {
                        try (ContextSnapshot.Scope ignored = parallelSnapshot.setThreadLocals()) {
                            return stepExecutor.executeStep(orderId, executionArn, "fetch-event-config",
                                    () -> eventConfigRepository.findById(request.eventId()));
                        }
                    });
                    CompletableFuture<List<OrderRecord>> previousOrdersFuture = CompletableFuture.supplyAsync(() -> {
                        try (ContextSnapshot.Scope ignored = parallelSnapshot.setThreadLocals()) {
                            return stepExecutor.executeStep(orderId, executionArn, "fetch-attendee-orders",
                                    () -> {
                                        if (properties.bugs().enabled() && properties.bugs().toctouDailyLimit()) {
                                            try {
                                                Thread.sleep(150);
                                            } catch (InterruptedException ie) {
                                                Thread.currentThread().interrupt();
                                            }
                                        }
                                        return orderRepository.findByAttendeeAndEventExcludingOrder(
                                                request.attendeeId(), request.eventId(), orderId);
                                    });
                        }
                    });

                    Optional<EventConfig> eventConfigOpt = configFuture.join();
                    List<OrderRecord> previousOrders = previousOrdersFuture.join();
                    stepExecutor.recordContextSucceeded(orderId, executionArn, "parallel-validation", "Parallel",
                            Map.of("eventFound", eventConfigOpt.isPresent(), "previousOrdersCount", previousOrders.size()));

                    List<String> validationErrors = new ArrayList<>();
                    if (eventConfigOpt.isEmpty()) {
                        validationErrors.add("Event " + request.eventId() + " does not exist");
                    } else {
                        EventConfig eventConfig = eventConfigOpt.get();
                        if (!eventConfig.storeOpen()) {
                            validationErrors.add("Store is currently closed");
                        }
                        int maxOrders = eventConfig.maxOrdersPerAttendee() > 0 ? eventConfig.maxOrdersPerAttendee() : 3;
                        boolean skipPending = properties.bugs().enabled() && properties.bugs().toctouDailyLimit();
                        long nonCancelledCount = previousOrders.stream()
                                .filter(o -> o.status() != OrderStatus.CANCELLED
                                        && (!skipPending || o.status() != OrderStatus.PENDING))
                                .count();
                        if (nonCancelledCount >= maxOrders) {
                            validationErrors.add("Daily limit of " + maxOrders + " orders exceeded (current: " + nonCancelledCount + ")");
                        }
                    }

                    if (!validationErrors.isEmpty()) {
                        String errorMessage = String.join("; ", validationErrors);
                        log.warn("Validation failed for order {}: {}", orderId, errorMessage);
                        Map<String, Object> result = handleCancellation(orderData, errorMessage, "system");
                        stepExecutor.recordExecutionSucceeded(orderId, executionArn, result);
                        return;
                    }

                    // Publish ORDER_PLACED
                    stepExecutor.executeStepVoid(orderId, executionArn, "publish-order-placed", () -> {
                        Map<String, Object> detail = new LinkedHashMap<>();
                        detail.put("attendeeId", orderData.attendeeId());
                        detail.put("eventId", orderData.eventId());
                        detail.put("orderDetails", orderData.orderDetails());

                        OrderEventMessage eventMsg = new OrderEventMessage("ORDER_PLACED", orderId, workflowTimestamp, detail);
                        eventBroker.publish("/coffee-ordering/orders/" + orderId, eventMsg);
                        eventBroker.publish("/coffee-ordering/attendee/" + orderData.attendeeId(), eventMsg);
                    });

                    // Update status to QUEUED
                    stepExecutor.executeStepVoid(orderId, executionArn, "update-status-queued", () -> {
                        Instant now = Instant.now();
                        orderRepository.updateStatusQueued(orderId, now);

                        Map<String, Object> detail = new LinkedHashMap<>();
                        detail.put("attendeeId", orderData.attendeeId());
                        detail.put("eventId", orderData.eventId());
                        detail.put("orderDetails", orderData.orderDetails());

                        OrderEventMessage eventMsg = new OrderEventMessage("ORDER_QUEUED", orderId, now, detail);
                        eventBroker.publish("/coffee-ordering/orders/" + orderId, eventMsg);
                        eventBroker.publish("/coffee-ordering/attendee/" + orderData.attendeeId(), eventMsg);
                        eventBroker.publish("/coffee-ordering/barista/queue", eventMsg);
                        queuedCounter.increment();
                        log.info("Order {} queued for event {} (attendee={})", orderId, orderData.eventId(), orderData.attendeeId());
                    });

                    // Register acceptance callback
                    registerCallback(
                            orderId,
                            executionArn,
                            "wait-acceptance",
                            OrderPhase.WAITING_ACCEPTANCE,
                            properties.workflow().acceptanceTimeoutSeconds(),
                            true
                    );
                });
    }

    public void handleCallback(
            String orderId,
            CallbackAction action,
            String baristaId,
            String reason,
            String cancelledBy
    ) {
        OrderRecord order = orderRepository.findById(orderId)
                .orElseThrow(() -> new ResourceNotFoundException("Order not found: " + orderId));

        String callbackId;
        String callbackName;

        switch (action) {
            case ACCEPT -> {
                if (order.currentPhase() != OrderPhase.WAITING_ACCEPTANCE
                        || order.callbackIds() == null
                        || order.callbackIds().acceptance() == null) {
                    throw new InvalidOrderStateException(
                            "Order " + orderId + " is not waiting for acceptance (phase: " + order.currentPhase() + ")");
                }
                callbackId = order.callbackIds().acceptance();
                callbackName = "wait-acceptance";
            }
            case COMPLETE -> {
                if (order.currentPhase() != OrderPhase.WAITING_COMPLETION
                        || order.callbackIds() == null
                        || order.callbackIds().completion() == null) {
                    throw new InvalidOrderStateException(
                            "Order " + orderId + " is not waiting for completion (phase: " + order.currentPhase() + ")");
                }
                callbackId = order.callbackIds().completion();
                callbackName = "wait-completion";
            }
            case CANCEL -> {
                if (order.activeCallbackId() == null
                        || (order.currentPhase() != OrderPhase.WAITING_ACCEPTANCE
                        && order.currentPhase() != OrderPhase.WAITING_COMPLETION)) {
                    throw new InvalidOrderStateException(
                            "Order is not in a waiting state and cannot be cancelled via callback (phase: "
                                    + order.currentPhase() + ")");
                }
                callbackId = order.activeCallbackId();
                callbackName = order.currentPhase() == OrderPhase.WAITING_ACCEPTANCE
                        ? "wait-acceptance"
                        : "wait-completion";
            }
            default -> throw new InvalidRequestException("Unsupported action: " + action);
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("action", action.name());
        if (action == CallbackAction.ACCEPT || action == CallbackAction.COMPLETE) {
            if (baristaId != null && !baristaId.isBlank()) {
                payload.put("baristaId", baristaId);
            }
        } else {
            payload.put("reason", reason != null && !reason.isBlank() ? reason : DEFAULT_USER_CANCEL_REASON);
            payload.put("cancelledBy", cancelledBy != null && !cancelledBy.isBlank() ? cancelledBy : "unknown");
        }
        String payloadJson = jsonMapper.writeValueAsString(payload);

        Instant now = Instant.now();
        boolean resolved = durableCallbackRepository.resolveCallbackAtomically(
                callbackId, CallbackStatus.SUCCEEDED, payloadJson, now);
        if (!resolved) {
            throw new InvalidOrderStateException("Callback " + callbackId + " for order " + orderId + " was already resolved");
        }

        String executionId = order.executionArn();
        stepExecutor.recordCallbackSucceeded(orderId, executionId, callbackName, callbackId, payloadJson);

        switch (action) {
            case CANCEL -> {
                String cancelReason = reason != null && !reason.isBlank() ? reason : DEFAULT_USER_CANCEL_REASON;
                String cancelActor = cancelledBy != null && !cancelledBy.isBlank() ? cancelledBy : "unknown";
                Map<String, Object> result = handleCancellation(order, cancelReason, cancelActor);
                stepExecutor.recordExecutionSucceeded(orderId, executionId, result);
            }
            case ACCEPT -> {
                String effectiveBaristaId = (baristaId != null && !baristaId.isBlank()) ? baristaId : "unknown";
                stepExecutor.executeStepVoid(orderId, executionId, "update-status-accepted", () -> {
                    if (properties.bugs().enabled() && properties.bugs().nonTransactionalSplit()
                            && (acceptSequence.incrementAndGet() % 4 == 0
                            || hasCustomization(order, "extra hot"))) {
                        throw new IllegalStateException(
                                "Simulated transient connection reset after callback resolution (non-transactional-split)");
                    }
                    Instant acceptedAt = Instant.now();
                    orderRepository.updateStatusAccepted(orderId, effectiveBaristaId, acceptedAt);

                    Map<String, Object> detail = new LinkedHashMap<>();
                    detail.put("attendeeId", order.attendeeId());
                    detail.put("baristaId", effectiveBaristaId);

                    OrderEventMessage eventMsg = new OrderEventMessage("ORDER_ACCEPTED", orderId, acceptedAt, detail);
                    eventBroker.publish("/coffee-ordering/orders/" + orderId, eventMsg);
                    eventBroker.publish("/coffee-ordering/attendee/" + order.attendeeId(), eventMsg);
                    acceptedCounter.increment();
                    log.info("Order {} accepted by barista {}", orderId, effectiveBaristaId);
                });

                registerCallback(
                        orderId,
                        executionId,
                        "wait-completion",
                        OrderPhase.WAITING_COMPLETION,
                        properties.workflow().completionTimeoutSeconds(),
                        false
                );
            }
            case COMPLETE -> {
                String effectiveBaristaId = (baristaId != null && !baristaId.isBlank()) ? baristaId : order.baristaId();
                Instant completedAt = stepExecutor.executeStep(orderId, executionId, "update-status-completed", () -> {
                    Instant ts = Instant.now();
                    orderRepository.updateStatusCompleted(orderId, effectiveBaristaId, ts);

                    Map<String, Object> detail = new LinkedHashMap<>();
                    detail.put("attendeeId", order.attendeeId());
                    if (effectiveBaristaId != null) {
                        detail.put("baristaId", effectiveBaristaId);
                    }

                    OrderEventMessage eventMsg = new OrderEventMessage("ORDER_COMPLETED", orderId, ts, detail);
                    eventBroker.publish("/coffee-ordering/orders/" + orderId, eventMsg);
                    eventBroker.publish("/coffee-ordering/attendee/" + order.attendeeId(), eventMsg);
                    completedCounter.increment();
                    log.info("Order {} completed by barista {}", orderId, effectiveBaristaId);
                    return ts;
                });

                Map<String, Object> completionResult = new LinkedHashMap<>();
                completionResult.put("orderId", orderId);
                completionResult.put("status", "COMPLETED");
                completionResult.put("attendeeId", order.attendeeId());
                completionResult.put("eventId", order.eventId());
                completionResult.put("orderDetails", order.orderDetails());
                if (effectiveBaristaId != null) {
                    completionResult.put("baristaId", effectiveBaristaId);
                }
                completionResult.put("timestamps", Map.of(
                        "placed", order.timestamps().placed().toString(),
                        "completed", completedAt.toString()
                ));
                stepExecutor.recordExecutionSucceeded(orderId, executionId, completionResult);
            }
        }
    }

    public void handleCallbackTimeout(DurableCallback callback) {
        Instant now = Instant.now();
        boolean transitioned = durableCallbackRepository.resolveCallbackAtomically(
                callback.callbackId(), CallbackStatus.TIMED_OUT, null, now);
        if (!transitioned) {
            return;
        }

        Optional<OrderRecord> orderOpt = orderRepository.findById(callback.orderId());
        if (orderOpt.isEmpty()) {
            return;
        }
        OrderRecord order = orderOpt.get();

        String callbackName = callback.phase() == OrderPhase.WAITING_ACCEPTANCE
                ? "wait-acceptance"
                : "wait-completion";
        String reason = callback.phase() == OrderPhase.WAITING_ACCEPTANCE
                ? ACCEPTANCE_TIMEOUT_REASON
                : COMPLETION_TIMEOUT_REASON;

        stepExecutor.recordCallbackFailed(
                order.orderId(),
                order.executionArn(),
                callbackName,
                callback.callbackId(),
                "Callback timed out"
        );
        timedOutCounter.increment();

        Map<String, Object> result = handleCancellation(order, reason, "system");
        stepExecutor.recordExecutionSucceeded(order.orderId(), order.executionArn(), result);
    }

    private void registerCallback(
            String orderId,
            String executionId,
            String callbackName,
            OrderPhase phase,
            long timeoutSeconds,
            boolean acceptance
    ) {
        String callbackId = UUID.randomUUID().toString();
        Instant now = Instant.now();
        Instant expiresAt = now.plusSeconds(Math.max(1L, timeoutSeconds));

        DurableCallback callback = new DurableCallback(
                callbackId,
                orderId,
                phase,
                CallbackStatus.PENDING,
                null,
                expiresAt,
                now,
                null
        );
        durableCallbackRepository.insert(callback);

        if (acceptance) {
            orderRepository.updatePhaseAndAcceptanceCallback(orderId, callbackId, now);
        } else {
            orderRepository.updatePhaseAndCompletionCallback(orderId, callbackId, now);
        }

        stepExecutor.recordCallbackStarted(orderId, executionId, callbackName, callbackId, timeoutSeconds);
        log.info("Registered {} callback {} for order {} (expiresAt={})", phase, callbackId, orderId, expiresAt);
    }

    private Map<String, Object> handleCancellation(OrderRecord order, String reason, String cancelledBy) {
        stepExecutor.executeStepVoid(order.orderId(), order.executionArn(), "handle-cancellation", () -> {
            Instant now = Instant.now();
            orderRepository.updateStatusCancelled(order.orderId(), reason, cancelledBy, now);

            Map<String, Object> detail = new LinkedHashMap<>();
            detail.put("attendeeId", order.attendeeId());
            detail.put("reason", reason);
            detail.put("cancelledBy", cancelledBy);

            OrderEventMessage eventMsg = new OrderEventMessage("ORDER_CANCELLED", order.orderId(), now, detail);
            eventBroker.publish("/coffee-ordering/orders/" + order.orderId(), eventMsg);
            eventBroker.publish("/coffee-ordering/attendee/" + order.attendeeId(), eventMsg);
            cancelledCounter.increment();
            log.info("Order {} cancelled by {}: {}", order.orderId(), cancelledBy, reason);
        });

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("orderId", order.orderId());
        result.put("status", "CANCELLED");
        result.put("reason", reason);
        result.put("cancelledBy", cancelledBy);
        return result;
    }

    private static void validatePlaceOrderRequest(PlaceOrderRequest request) {
        if (request == null) {
            throw new InvalidRequestException("Request body is required");
        }
        if (request.attendeeId() == null || request.attendeeId().isBlank()) {
            throw new InvalidRequestException("attendeeId is required");
        }
        if (request.eventId() == null || request.eventId().isBlank()) {
            throw new InvalidRequestException("eventId is required");
        }
        if (request.orderDetails() == null) {
            throw new InvalidRequestException("orderDetails is required");
        }
        if (request.orderDetails().drinkType() == null || request.orderDetails().drinkType().isBlank()) {
            throw new InvalidRequestException("orderDetails.drinkType is required");
        }
        if (request.orderDetails().size() == null || request.orderDetails().size().isBlank()) {
            throw new InvalidRequestException("orderDetails.size is required");
        }
    }

    private static boolean hasCustomization(OrderRecord order, String target) {
        if (order.orderDetails() == null || order.orderDetails().customizations() == null) {
            return false;
        }
        return order.orderDetails().customizations().stream()
                .anyMatch(c -> c != null && c.toLowerCase().contains(target));
    }
}
