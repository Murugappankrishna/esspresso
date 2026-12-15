package space.murugappan.esspresso;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.MediaType;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.reactive.socket.WebSocketMessage;
import org.springframework.web.reactive.socket.client.ReactorNettyWebSocketClient;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.publisher.Sinks;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

import java.net.URI;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class RealtimeWebSocketIntegrationTest {

    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};

    @LocalServerPort
    private int port;

    @Autowired
    private JsonMapper jsonMapper;

    @Test
    void webSocketReceivesStoreStatusChangedAndOrderQueuedEvents() throws Exception {
        ReactorNettyWebSocketClient wsClient = new ReactorNettyWebSocketClient();
        WebClient httpClient = WebClient.builder()
                .baseUrl("http://localhost:" + port)
                .build();

        Sinks.Many<String> outbound = Sinks.many().unicast().onBackpressureBuffer();
        CountDownLatch ackLatch = new CountDownLatch(1);
        CountDownLatch subscribedLatch = new CountDownLatch(2);
        CountDownLatch dataLatch = new CountDownLatch(2);

        List<Map<String, Object>> receivedDataEvents = new CopyOnWriteArrayList<>();

        var wsSubscription = wsClient.execute(
                URI.create("ws://localhost:" + port + "/ws/events"),
                session -> {
                    Mono<Void> send = session.send(outbound.asFlux().map(session::textMessage));
                    Mono<Void> receive = session.receive()
                            .map(WebSocketMessage::getPayloadAsText)
                            .doOnNext(text -> {
                                Map<String, Object> frame = jsonMapper.readValue(text, MAP_TYPE);
                                String type = String.valueOf(frame.get("type"));
                                switch (type) {
                                    case "connection_ack" -> ackLatch.countDown();
                                    case "subscribe_success" -> subscribedLatch.countDown();
                                    case "data" -> {
                                        receivedDataEvents.add(frame);
                                        dataLatch.countDown();
                                    }
                                    default -> {
                                    }
                                }
                            })
                            .then();
                    return Mono.zip(send, receive).then();
                }
        ).subscribe();

        try {
            outbound.tryEmitNext(jsonMapper.writeValueAsString(Map.of("type", "connection_init")));
            assertThat(ackLatch.await(5, TimeUnit.SECONDS)).isTrue();

            outbound.tryEmitNext(jsonMapper.writeValueAsString(Map.of(
                    "type", "subscribe",
                    "id", "sub-store",
                    "channel", "/coffee-ordering/store/coffee-shop"
            )));
            outbound.tryEmitNext(jsonMapper.writeValueAsString(Map.of(
                    "type", "subscribe",
                    "id", "sub-queue",
                    "channel", "/coffee-ordering/barista/queue"
            )));
            assertThat(subscribedLatch.await(5, TimeUnit.SECONDS)).isTrue();

            // Trigger STORE_STATUS_CHANGED
            httpClient.post()
                    .uri("/store/status")
                    .contentType(MediaType.APPLICATION_JSON)
                    .bodyValue(Map.of("eventId", "coffee-shop", "storeOpen", true))
                    .retrieve()
                    .toBodilessEntity()
                    .block(Duration.ofSeconds(5));

            // Trigger ORDER_QUEUED
            String attendeeId = "ws-attendee-" + UUID.randomUUID();
            httpClient.post()
                    .uri("/orders")
                    .contentType(MediaType.APPLICATION_JSON)
                    .bodyValue(Map.of(
                            "attendeeId", attendeeId,
                            "eventId", "coffee-shop",
                            "orderDetails", Map.of(
                                    "drinkType", "latte",
                                    "size", "large",
                                    "customizations", List.of("vanilla")
                            )
                    ))
                    .retrieve()
                    .toBodilessEntity()
                    .block(Duration.ofSeconds(5));

            assertThat(dataLatch.await(10, TimeUnit.SECONDS)).isTrue();

            List<String> eventTypes = Flux.fromIterable(receivedDataEvents)
                    .map(frame -> {
                        String eventJson = String.valueOf(frame.get("event"));
                        Map<String, Object> parsed = jsonMapper.readValue(eventJson, MAP_TYPE);
                        return String.valueOf(parsed.get("type"));
                    })
                    .collectList()
                    .block();

            assertThat(eventTypes).contains("STORE_STATUS_CHANGED", "ORDER_QUEUED");
        } finally {
            outbound.tryEmitComplete();
            wsSubscription.dispose();
        }
    }
}
