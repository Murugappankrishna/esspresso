package space.murugappan.esspresso;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webtestclient.autoconfigure.AutoConfigureWebTestClient;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.reactive.server.WebTestClient;
import space.murugappan.esspresso.api.dto.ExecutionHistoryResponse;
import space.murugappan.esspresso.api.dto.PlaceOrderResponse;
import space.murugappan.esspresso.model.OrderRecord;
import space.murugappan.esspresso.model.OrderStatus;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "esspresso.bugs.enabled=true",
                "esspresso.bugs.stale-cache-headers=true",
                "esspresso.bugs.toctou-daily-limit=true",
                "esspresso.bugs.non-transactional-split=true",
                "esspresso.bugs.non-idempotent-retry=true",
                "esspresso.bugs.ws-subscribe-race=true"
        }
)
@AutoConfigureWebTestClient
class ProductionBugsVerificationTest {

    @Autowired
    private WebTestClient webTestClient;

    @Test
    void staleCacheHeadersAreReturnedOnGetEndpoints() {
        webTestClient.get()
                .uri("/orders?eventId=coffee-shop")
                .exchange()
                .expectStatus().isOk()
                .expectHeader().valueEquals("Cache-Control", "public, max-age=30");

        webTestClient.get()
                .uri("/config/coffee-shop")
                .exchange()
                .expectStatus().isOk()
                .expectHeader().valueEquals("Cache-Control", "public, max-age=30");
    }

    @Test
    void toctouDailyLimitAllowsConcurrentOrdersToExceedMaxLimit() {
        String attendeeId = "race-" + UUID.randomUUID();
        List<CompletableFuture<String>> futures = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            futures.add(CompletableFuture.supplyAsync(() -> placeOrder(attendeeId, "latte", List.of()).orderId()));
        }
        List<String> orderIds = futures.stream().map(CompletableFuture::join).toList();

        for (String orderId : orderIds) {
            OrderRecord record = awaitTerminalOrQueued(orderId);
            assertThat(record.status()).isEqualTo(OrderStatus.QUEUED);
        }
    }

    @Test
    void nonTransactionalSplitLeavesOrderStuckQueuedAfterCallbackResolved() {
        String attendeeId = "split-" + UUID.randomUUID();
        String orderId = placeOrder(attendeeId, "latte", List.of("extra hot")).orderId();
        awaitTerminalOrQueued(orderId);

        // First accept resolves callback atomically then fails before updating order status
        webTestClient.post()
                .uri("/barista/accept/{orderId}", orderId)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("baristaId", "barista-1"))
                .exchange()
                .expectStatus().is5xxServerError();

        // Retry now returns 409 because callback row was already committed as SUCCEEDED
        webTestClient.post()
                .uri("/barista/accept/{orderId}", orderId)
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of("baristaId", "barista-1"))
                .exchange()
                .expectStatus().isEqualTo(HttpStatus.CONFLICT);

        OrderRecord stuckOrder = getOrder(orderId);
        assertThat(stuckOrder.status()).isEqualTo(OrderStatus.QUEUED);
    }

    @Test
    @SuppressWarnings("unchecked")
    void nonIdempotentRetryLeavesCortadoOrderOrphanedInPending() {
        String attendeeId = "retry-" + UUID.randomUUID();
        String orderId = placeOrder(attendeeId, "cortado", List.of()).orderId();

        Instant deadline = Instant.now().plus(Duration.ofSeconds(5));
        List<Map<String, Object>> events = List.of();
        while (Instant.now().isBefore(deadline)) {
            ExecutionHistoryResponse history = webTestClient.get()
                    .uri("/execution/history?orderId={orderId}", orderId)
                    .exchange()
                    .expectStatus().isOk()
                    .expectBody(ExecutionHistoryResponse.class)
                    .returnResult()
                    .getResponseBody();
            if (history != null && history.history().get("Events") instanceof List<?> rawEvents) {
                events = (List<Map<String, Object>>) rawEvents;
                if (events.stream().anyMatch(e -> "StepFailed".equals(e.get("EventType")))) {
                    break;
                }
            }
            sleep(30);
        }

        assertThat(events)
                .anySatisfy(e -> assertThat(e.get("EventType")).isEqualTo("StepFailed"));
        assertThat(getOrder(orderId).status()).isEqualTo(OrderStatus.PENDING);
    }

    private PlaceOrderResponse placeOrder(String attendeeId, String drinkType, List<String> customizations) {
        PlaceOrderResponse res = webTestClient.post()
                .uri("/orders")
                .contentType(MediaType.APPLICATION_JSON)
                .bodyValue(Map.of(
                        "attendeeId", attendeeId,
                        "eventId", "coffee-shop",
                        "orderDetails", Map.of(
                                "drinkType", drinkType,
                                "size", "medium",
                                "customizations", customizations
                        )
                ))
                .exchange()
                .expectStatus().isAccepted()
                .expectBody(PlaceOrderResponse.class)
                .returnResult()
                .getResponseBody();
        assertThat(res).isNotNull();
        return res;
    }

    private OrderRecord getOrder(String orderId) {
        OrderRecord order = webTestClient.get()
                .uri("/orders/{orderId}", orderId)
                .exchange()
                .expectStatus().isOk()
                .expectBody(OrderRecord.class)
                .returnResult()
                .getResponseBody();
        assertThat(order).isNotNull();
        return order;
    }

    private OrderRecord awaitTerminalOrQueued(String orderId) {
        Instant deadline = Instant.now().plus(Duration.ofSeconds(5));
        while (Instant.now().isBefore(deadline)) {
            OrderRecord record = webTestClient.get()
                    .uri("/orders/{orderId}", orderId)
                    .exchange()
                    .returnResult(OrderRecord.class)
                    .getResponseBody()
                    .blockFirst();
            if (record != null && record.status() != OrderStatus.PENDING) {
                return record;
            }
            sleep(25);
        }
        throw new AssertionError("Order " + orderId + " remained PENDING");
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new RuntimeException(e);
        }
    }
}
