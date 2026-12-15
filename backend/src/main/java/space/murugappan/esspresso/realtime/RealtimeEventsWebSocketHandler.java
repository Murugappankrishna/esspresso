package space.murugappan.esspresso.realtime;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.socket.WebSocketHandler;
import org.springframework.web.reactive.socket.WebSocketMessage;
import org.springframework.web.reactive.socket.WebSocketSession;
import reactor.core.Disposable;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.publisher.Sinks;
import space.murugappan.esspresso.config.EsspressoProperties;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;

@Component
public class RealtimeEventsWebSocketHandler implements WebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(RealtimeEventsWebSocketHandler.class);
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};

    private final RealtimeEventBroker broker;
    private final JsonMapper jsonMapper;
    private final long heartbeatIntervalSeconds;

    public RealtimeEventsWebSocketHandler(
            RealtimeEventBroker broker,
            JsonMapper jsonMapper,
            EsspressoProperties properties
    ) {
        this.broker = broker;
        this.jsonMapper = jsonMapper;
        this.heartbeatIntervalSeconds = Math.max(1, properties.websocket().heartbeatIntervalSeconds());
    }

    @Override
    public Mono<Void> handle(WebSocketSession session) {
        Sinks.Many<String> outbound = Sinks.many().unicast().onBackpressureBuffer();
        ConcurrentHashMap<String, Disposable> subscriptions = new ConcurrentHashMap<>();
        AtomicReference<Disposable> heartbeatRef = new AtomicReference<>();

        Mono<Void> input = session.receive()
                .map(WebSocketMessage::getPayloadAsText)
                .doOnNext(text -> handleInbound(text, outbound, subscriptions, heartbeatRef))
                .doOnError(err -> log.debug("WebSocket session {} receive error: {}", session.getId(), err.getMessage()))
                .doFinally(signalType -> cleanup(subscriptions, heartbeatRef, outbound))
                .then();

        Mono<Void> output = session.send(outbound.asFlux().map(session::textMessage));

        return Mono.zip(input, output).then();
    }

    private void handleInbound(
            String text,
            Sinks.Many<String> outbound,
            ConcurrentHashMap<String, Disposable> subscriptions,
            AtomicReference<Disposable> heartbeatRef
    ) {
        Map<String, Object> message;
        try {
            message = jsonMapper.readValue(text, MAP_TYPE);
        } catch (Exception e) {
            sendJson(outbound, Map.of(
                    "type", "error",
                    "errors", List.of(Map.of(
                            "errorType", "MalformedMessage",
                            "message", "Invalid JSON message"
                    ))
            ));
            return;
        }

        String type = asString(message.get("type"));
        switch (type) {
            case "connection_init" -> {
                sendJson(outbound, Map.of("type", "connection_ack"));
                startHeartbeat(outbound, heartbeatRef);
            }
            case "ping" -> sendJson(outbound, Map.of("type", "ka"));
            case "subscribe" -> handleSubscribe(message, outbound, subscriptions);
            case "unsubscribe" -> handleUnsubscribe(message, outbound, subscriptions);
            default -> sendJson(outbound, Map.of(
                    "type", "error",
                    "errors", List.of(Map.of(
                            "errorType", "UnsupportedOperation",
                            "message", "Unsupported message type: " + type
                    ))
            ));
        }
    }

    private void handleSubscribe(
            Map<String, Object> message,
            Sinks.Many<String> outbound,
            ConcurrentHashMap<String, Disposable> subscriptions
    ) {
        String id = asString(message.get("id"));
        String channel = asString(message.get("channel"));

        if (id.isBlank() || channel.isBlank()) {
            sendJson(outbound, Map.of(
                    "type", "subscribe_error",
                    "id", id,
                    "errors", List.of(Map.of(
                            "errorType", "InvalidSubscription",
                            "message", "Both id and channel are required"
                    ))
            ));
            return;
        }

        Disposable previous = subscriptions.remove(id);
        if (previous != null) {
            previous.dispose();
        }

        Disposable sub = broker.subscribe(channel).subscribe(published ->
                sendJson(outbound, Map.of(
                        "type", "data",
                        "id", id,
                        "event", published.payloadJson()
                ))
        );
        subscriptions.put(id, sub);

        sendJson(outbound, Map.of(
                "type", "subscribe_success",
                "id", id
        ));
    }

    private void handleUnsubscribe(
            Map<String, Object> message,
            Sinks.Many<String> outbound,
            ConcurrentHashMap<String, Disposable> subscriptions
    ) {
        String id = asString(message.get("id"));
        Disposable removed = subscriptions.remove(id);
        if (removed != null) {
            removed.dispose();
        }
        sendJson(outbound, Map.of(
                "type", "unsubscribe_success",
                "id", id
        ));
    }

    private void startHeartbeat(
            Sinks.Many<String> outbound,
            AtomicReference<Disposable> heartbeatRef
    ) {
        if (heartbeatRef.get() != null) {
            return;
        }
        Disposable heartbeat = Flux.interval(Duration.ofSeconds(heartbeatIntervalSeconds))
                .subscribe(tick -> sendJson(outbound, Map.of("type", "ka")));
        if (!heartbeatRef.compareAndSet(null, heartbeat)) {
            heartbeat.dispose();
        }
    }

    private void sendJson(Sinks.Many<String> outbound, Map<String, Object> payload) {
        String json = jsonMapper.writeValueAsString(payload);
        synchronized (outbound) {
            outbound.tryEmitNext(json);
        }
    }

    private void cleanup(
            ConcurrentHashMap<String, Disposable> subscriptions,
            AtomicReference<Disposable> heartbeatRef,
            Sinks.Many<String> outbound
    ) {
        Disposable heartbeat = heartbeatRef.getAndSet(null);
        if (heartbeat != null) {
            heartbeat.dispose();
        }
        subscriptions.values().forEach(Disposable::dispose);
        subscriptions.clear();
        synchronized (outbound) {
            outbound.tryEmitComplete();
        }
    }

    private static String asString(Object value) {
        return value != null ? value.toString() : "";
    }
}
