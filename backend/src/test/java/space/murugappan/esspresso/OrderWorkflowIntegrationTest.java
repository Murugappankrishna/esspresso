package space.murugappan.esspresso;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webtestclient.autoconfigure.AutoConfigureWebTestClient;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.reactive.server.WebTestClient;
import space.murugappan.esspresso.api.dto.ActionResponse;
import space.murugappan.esspresso.api.dto.ApiErrorResponse;
import space.murugappan.esspresso.api.dto.ExecutionHistoryResponse;
import space.murugappan.esspresso.api.dto.GetOrdersResponse;
import space.murugappan.esspresso.api.dto.OrderCountResponse;
import space.murugappan.esspresso.api.dto.PlaceOrderResponse;
import space.murugappan.esspresso.model.OrderPhase;
import space.murugappan.esspresso.model.OrderRecord;
import space.murugappan.esspresso.model.OrderStatus;
import space.murugappan.esspresso.workflow.OrderWorkflowService;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureWebTestClient
class OrderWorkflowIntegrationTest {

    @Autowired
    private WebTestClient webTestClient;

    @Autowired
    private JdbcClient jdbcClient;

    @Test
    void happyPathEndToEnd() {
        String attendeeId = "attendee-" + UUID.randomUUID();
        OrderCountResponse initialCount = getOrderCount(attendeeId, "coffee-shop");
        assertThat(initialCount.count()).isZero();

        PlaceOrderResponse placed = placeOrder(attendeeId, "coffee-shop", "latte", "medium", List.of("oat milk"));
        assertThat(placed.orderId()).isNotBlank();
        assertThat(placed.status()).isEqualTo(OrderStatus.PENDING);

        OrderRecord queued = awaitOrderStatus(placed.orderId(), OrderStatus.QUEUED);
        assertThat(queued.currentPhase()).isEqualTo(OrderPhase.WAITING_ACCEPTANCE);

        GetOrdersResponse listed = webTestClient.get()
                .uri("/orders?eventId=coffee-shop")
                .exchange()
                .expectStatus().isOk()
                .expectBody(GetOrdersResponse.class)
                .returnResult()
                .getResponseBody();
        assertThat(listed).isNotNull();
        assertThat(listed.orders()).extracting(OrderRecord::orderId).contains(placed.orderId());

        ActionResponse acceptRes = webTestClient.post()
                .uri("/barista/accept/{orderId}", placed.orderId())
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("baristaId", "barista-1"))
                .exchange()
                .expectStatus().isOk()
                .expectBody(ActionResponse.class)
                .returnResult()
                .getResponseBody();
        assertThat(acceptRes).isNotNull();
        assertThat(acceptRes.success()).isTrue();

        OrderRecord accepted = getOrder(placed.orderId());
        assertThat(accepted.status()).isEqualTo(OrderStatus.ACCEPTED);
        assertThat(accepted.currentPhase()).isEqualTo(OrderPhase.WAITING_COMPLETION);
        assertThat(accepted.baristaId()).isEqualTo("barista-1");

        ActionResponse completeRes = webTestClient.post()
                .uri("/barista/complete/{orderId}", placed.orderId())
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("baristaId", "barista-1"))
                .exchange()
                .expectStatus().isOk()
                .expectBody(ActionResponse.class)
                .returnResult()
                .getResponseBody();
        assertThat(completeRes).isNotNull();
        assertThat(completeRes.success()).isTrue();

        OrderRecord completed = getOrder(placed.orderId());
        assertThat(completed.status()).isEqualTo(OrderStatus.COMPLETED);
        assertThat(completed.currentPhase()).isEqualTo(OrderPhase.COMPLETED);

        OrderCountResponse afterCount = getOrderCount(attendeeId, "coffee-shop");
        assertThat(afterCount.count()).isEqualTo(initialCount.count() + 1);

        ExecutionHistoryResponse history = getExecutionHistory(placed.orderId());
        Set<String> tokens = extractEventTokens(history);
        assertThat(tokens).contains(
                "ExecutionStarted",
                "initialize-order",
                "parallel-validation",
                "fetch-event-config",
                "fetch-attendee-orders",
                "publish-order-placed",
                "update-status-queued",
                "wait-acceptance",
                "update-status-accepted",
                "wait-completion",
                "update-status-completed",
                "ExecutionSucceeded"
        );
    }

    @Test
    void validationFailureWhenStoreClosed() {
        String attendeeId = "attendee-" + UUID.randomUUID();
        setStoreOpen("coffee-shop", false);
        try {
            PlaceOrderResponse placed = placeOrder(attendeeId, "coffee-shop", "espresso", "small", List.of());
            OrderRecord cancelled = awaitOrderStatus(placed.orderId(), OrderStatus.CANCELLED);
            assertThat(cancelled.cancelledBy()).isEqualTo("system");
            assertThat(cancelled.cancellationReason()).contains("Store is currently closed");
        } finally {
            setStoreOpen("coffee-shop", true);
        }
    }

    @Test
    void validationFailureWhenDailyLimitExceeded() {
        String attendeeId = "attendee-" + UUID.randomUUID();
        for (int i = 0; i < 3; i++) {
            PlaceOrderResponse placed = placeOrder(attendeeId, "coffee-shop", "americano", "medium", List.of());
            awaitOrderStatus(placed.orderId(), OrderStatus.QUEUED);
        }

        PlaceOrderResponse fourth = placeOrder(attendeeId, "coffee-shop", "americano", "medium", List.of());
        OrderRecord cancelled = awaitOrderStatus(fourth.orderId(), OrderStatus.CANCELLED);
        assertThat(cancelled.cancelledBy()).isEqualTo("system");
        assertThat(cancelled.cancellationReason()).contains("Daily limit of 3 orders exceeded");
    }

    @Test
    void validationFailureWhenEventDoesNotExist() {
        String attendeeId = "attendee-" + UUID.randomUUID();
        String missingEventId = "missing-event-" + UUID.randomUUID();
        PlaceOrderResponse placed = placeOrder(attendeeId, missingEventId, "mocha", "large", List.of());
        OrderRecord cancelled = awaitOrderStatus(placed.orderId(), OrderStatus.CANCELLED);
        assertThat(cancelled.cancelledBy()).isEqualTo("system");
        assertThat(cancelled.cancellationReason()).contains("does not exist");
    }

    @Test
    void attendeeCancelsWhileQueuedAndBaristaCancelsWhileAccepted() {
        String attendeeId = "attendee-" + UUID.randomUUID();
        PlaceOrderResponse queuedOrder = placeOrder(attendeeId, "coffee-shop", "cappuccino", "medium", List.of());
        awaitOrderStatus(queuedOrder.orderId(), OrderStatus.QUEUED);

        webTestClient.post()
                .uri("/orders/{orderId}/cancel", queuedOrder.orderId())
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("reason", "Changed my mind", "cancelledBy", "attendee"))
                .exchange()
                .expectStatus().isOk()
                .expectBody(ActionResponse.class)
                .value(res -> assertThat(res.success()).isTrue());

        OrderRecord cancelledByAttendee = getOrder(queuedOrder.orderId());
        assertThat(cancelledByAttendee.status()).isEqualTo(OrderStatus.CANCELLED);
        assertThat(cancelledByAttendee.cancelledBy()).isEqualTo("attendee");
        assertThat(cancelledByAttendee.cancellationReason()).isEqualTo("Changed my mind");

        PlaceOrderResponse acceptedOrder = placeOrder(attendeeId, "coffee-shop", "flat white", "small", List.of());
        awaitOrderStatus(acceptedOrder.orderId(), OrderStatus.QUEUED);

        webTestClient.post()
                .uri("/barista/accept/{orderId}", acceptedOrder.orderId())
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("baristaId", "barista-2"))
                .exchange()
                .expectStatus().isOk();

        webTestClient.post()
                .uri("/orders/{orderId}/cancel", acceptedOrder.orderId())
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("reason", "Out of beans", "cancelledBy", "barista"))
                .exchange()
                .expectStatus().isOk()
                .expectBody(ActionResponse.class)
                .value(res -> assertThat(res.success()).isTrue());

        OrderRecord cancelledByBarista = getOrder(acceptedOrder.orderId());
        assertThat(cancelledByBarista.status()).isEqualTo(OrderStatus.CANCELLED);
        assertThat(cancelledByBarista.cancelledBy()).isEqualTo("barista");
        assertThat(cancelledByBarista.cancellationReason()).isEqualTo("Out of beans");
    }

    @Test
    void invalidRequestsAndInvalidStateTransitionsReturnExpectedErrors() {
        // Invalid order body (missing attendeeId & orderDetails)
        ApiErrorResponse invalidBodyErr = webTestClient.post()
                .uri("/orders")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("eventId", "coffee-shop"))
                .exchange()
                .expectStatus().isBadRequest()
                .expectBody(ApiErrorResponse.class)
                .returnResult()
                .getResponseBody();
        assertThat(invalidBodyErr).isNotNull();
        assertThat(invalidBodyErr.error().code()).isEqualTo("INVALID_REQUEST");

        // Unknown order -> 404
        ApiErrorResponse notFoundErr = webTestClient.get()
                .uri("/orders/{orderId}", "unknown-" + UUID.randomUUID())
                .exchange()
                .expectStatus().isNotFound()
                .expectBody(ApiErrorResponse.class)
                .returnResult()
                .getResponseBody();
        assertThat(notFoundErr).isNotNull();
        assertThat(notFoundErr.error().code()).isEqualTo("NOT_FOUND");

        // Prepare a queued order
        String attendeeId = "attendee-" + UUID.randomUUID();
        PlaceOrderResponse placed = placeOrder(attendeeId, "coffee-shop", "latte", "medium", List.of());
        awaitOrderStatus(placed.orderId(), OrderStatus.QUEUED);

        // Completing a queued order -> 400 INVALID_ORDER_STATE
        assertBadOrderState(webTestClient.post()
                .uri("/barista/complete/{orderId}", placed.orderId())
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("baristaId", "barista-1")));

        // Accept order
        webTestClient.post()
                .uri("/barista/accept/{orderId}", placed.orderId())
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("baristaId", "barista-1"))
                .exchange()
                .expectStatus().isOk();

        // Accepting an already accepted order -> 400 INVALID_ORDER_STATE
        assertBadOrderState(webTestClient.post()
                .uri("/barista/accept/{orderId}", placed.orderId())
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("baristaId", "barista-2")));

        // Complete order
        webTestClient.post()
                .uri("/barista/complete/{orderId}", placed.orderId())
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("baristaId", "barista-1"))
                .exchange()
                .expectStatus().isOk();

        // Accepting a completed order -> 400 INVALID_ORDER_STATE
        assertBadOrderState(webTestClient.post()
                .uri("/barista/accept/{orderId}", placed.orderId())
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("baristaId", "barista-1")));

        // Cancelling a completed order -> 400 INVALID_ORDER_STATE
        assertBadOrderState(webTestClient.post()
                .uri("/orders/{orderId}/cancel", placed.orderId())
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("reason", "Too late", "cancelledBy", "attendee")));
    }

    @Test
    void acceptanceAndCompletionTimeoutsTriggerSystemCancellation() {
        String attendeeId = "attendee-" + UUID.randomUUID();

        // 1. Acceptance timeout
        PlaceOrderResponse first = placeOrder(attendeeId, "coffee-shop", "cortado", "small", List.of());
        OrderRecord queuedFirst = awaitOrderStatus(first.orderId(), OrderStatus.QUEUED);
        assertThat(queuedFirst.activeCallbackId()).isNotBlank();

        backdateCallbackExpiry(queuedFirst.activeCallbackId());

        OrderRecord timedOutAcceptance = awaitOrderStatus(first.orderId(), OrderStatus.CANCELLED);
        assertThat(timedOutAcceptance.cancelledBy()).isEqualTo("system");
        assertThat(timedOutAcceptance.cancellationReason()).isEqualTo(OrderWorkflowService.ACCEPTANCE_TIMEOUT_REASON);

        ExecutionHistoryResponse acceptanceHistory = getExecutionHistory(first.orderId());
        assertThat(extractEventTokens(acceptanceHistory)).contains("CallbackFailed");

        // 2. Completion timeout
        PlaceOrderResponse second = placeOrder(attendeeId, "coffee-shop", "macchiato", "small", List.of());
        awaitOrderStatus(second.orderId(), OrderStatus.QUEUED);

        webTestClient.post()
                .uri("/barista/accept/{orderId}", second.orderId())
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("baristaId", "barista-timeout"))
                .exchange()
                .expectStatus().isOk();

        OrderRecord acceptedSecond = getOrder(second.orderId());
        assertThat(acceptedSecond.status()).isEqualTo(OrderStatus.ACCEPTED);
        assertThat(acceptedSecond.currentPhase()).isEqualTo(OrderPhase.WAITING_COMPLETION);
        assertThat(acceptedSecond.activeCallbackId()).isNotBlank();

        backdateCallbackExpiry(acceptedSecond.activeCallbackId());

        OrderRecord timedOutCompletion = awaitOrderStatus(second.orderId(), OrderStatus.CANCELLED);
        assertThat(timedOutCompletion.cancelledBy()).isEqualTo("system");
        assertThat(timedOutCompletion.cancellationReason()).isEqualTo(OrderWorkflowService.COMPLETION_TIMEOUT_REASON);

        ExecutionHistoryResponse completionHistory = getExecutionHistory(second.orderId());
        assertThat(extractEventTokens(completionHistory)).contains("CallbackFailed");
    }

    private PlaceOrderResponse placeOrder(
            String attendeeId,
            String eventId,
            String drinkType,
            String size,
            List<String> customizations
    ) {
        Map<String, Object> body = Map.of(
                "attendeeId", attendeeId,
                "eventId", eventId,
                "orderDetails", Map.of(
                        "drinkType", drinkType,
                        "size", size,
                        "customizations", customizations
                )
        );
        PlaceOrderResponse response = webTestClient.post()
                .uri("/orders")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(body)
                .exchange()
                .expectStatus().isAccepted()
                .expectBody(PlaceOrderResponse.class)
                .returnResult()
                .getResponseBody();
        assertThat(response).isNotNull();
        return response;
    }

    private OrderRecord getOrder(String orderId) {
        OrderRecord record = webTestClient.get()
                .uri("/orders/{orderId}", orderId)
                .exchange()
                .expectStatus().isOk()
                .expectBody(OrderRecord.class)
                .returnResult()
                .getResponseBody();
        assertThat(record).isNotNull();
        return record;
    }

    private OrderCountResponse getOrderCount(String attendeeId, String eventId) {
        OrderCountResponse response = webTestClient.get()
                .uri(uriBuilder -> uriBuilder.path("/orders/count")
                        .queryParam("attendeeId", attendeeId)
                        .queryParam("eventId", eventId)
                        .build())
                .exchange()
                .expectStatus().isOk()
                .expectBody(OrderCountResponse.class)
                .returnResult()
                .getResponseBody();
        assertThat(response).isNotNull();
        return response;
    }

    private ExecutionHistoryResponse getExecutionHistory(String orderId) {
        ExecutionHistoryResponse response = webTestClient.get()
                .uri(uriBuilder -> uriBuilder.path("/execution/history")
                        .queryParam("orderId", orderId)
                        .build())
                .exchange()
                .expectStatus().isOk()
                .expectBody(ExecutionHistoryResponse.class)
                .returnResult()
                .getResponseBody();
        assertThat(response).isNotNull();
        return response;
    }

    private void setStoreOpen(String eventId, boolean storeOpen) {
        webTestClient.post()
                .uri("/store/status")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("eventId", eventId, "storeOpen", storeOpen))
                .exchange()
                .expectStatus().isOk();
    }

    private void assertBadOrderState(WebTestClient.RequestHeadersSpec<?> request) {
        ApiErrorResponse error = request.exchange()
                .expectStatus().isBadRequest()
                .expectBody(ApiErrorResponse.class)
                .returnResult()
                .getResponseBody();
        assertThat(error).isNotNull();
        assertThat(error.error().code()).isEqualTo("INVALID_ORDER_STATE");
    }

    private void backdateCallbackExpiry(String callbackId) {
        int updated = jdbcClient.sql("UPDATE durable_callbacks SET expires_at = :expiresAt WHERE callback_id = :callbackId")
                .param("expiresAt", Timestamp.from(Instant.now().minusSeconds(5)))
                .param("callbackId", callbackId)
                .update();
        assertThat(updated).isEqualTo(1);
    }

    private OrderRecord awaitOrderStatus(String orderId, OrderStatus expectedStatus) {
        Instant deadline = Instant.now().plus(Duration.ofSeconds(10));
        OrderRecord latest = null;
        while (Instant.now().isBefore(deadline)) {
            var result = webTestClient.get()
                    .uri("/orders/{orderId}", orderId)
                    .exchange()
                    .expectBody(OrderRecord.class)
                    .returnResult();
            if (result.getStatus().is2xxSuccessful() && result.getResponseBody() != null) {
                latest = result.getResponseBody();
                if (latest.status() == expectedStatus) {
                    return latest;
                }
            }
            try {
                Thread.sleep(50);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new AssertionError("Interrupted while polling order " + orderId, e);
            }
        }
        throw new AssertionError("Timed out waiting for order " + orderId + " to reach " + expectedStatus
                + "; last observed: " + latest);
    }

    @SuppressWarnings("unchecked")
    private static Set<String> extractEventTokens(ExecutionHistoryResponse history) {
        Object eventsObj = history.history().get("Events");
        assertThat(eventsObj).isInstanceOf(List.class);
        List<Map<String, Object>> events = new ArrayList<>((List<Map<String, Object>>) eventsObj);
        Set<String> tokens = new HashSet<>();
        for (Map<String, Object> event : events) {
            Object eventType = event.get("EventType");
            if (eventType != null) {
                tokens.add(eventType.toString());
            }
            Object name = event.get("Name");
            if (name != null) {
                tokens.add(name.toString());
            }
        }
        return tokens;
    }
}
