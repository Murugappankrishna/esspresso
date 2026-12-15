package space.murugappan.esspresso.realtime;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Sinks;
import space.murugappan.esspresso.config.EsspressoProperties;
import tools.jackson.databind.json.JsonMapper;

@Component
public class RealtimeEventBroker {

    private static final Logger log = LoggerFactory.getLogger(RealtimeEventBroker.class);

    private final JsonMapper jsonMapper;
    private final EsspressoProperties properties;
    private final Sinks.Many<PublishedEvent> sink;

    public RealtimeEventBroker(JsonMapper jsonMapper, EsspressoProperties properties) {
        this.jsonMapper = jsonMapper;
        this.properties = properties;
        boolean allOrNothing = properties.bugs().enabled() && properties.bugs().wsSubscribeRace();
        this.sink = allOrNothing
                ? Sinks.many().multicast().directAllOrNothing()
                : Sinks.many().multicast().directBestEffort();
    }

    public static String normalizeChannel(String channel) {
        if (channel == null || channel.isBlank()) {
            return "/";
        }
        return channel.startsWith("/") ? channel : "/" + channel;
    }

    public void publish(String channel, Object event) {
        String normalized = normalizeChannel(channel);
        String payloadJson = (event instanceof String s) ? s : jsonMapper.writeValueAsString(event);
        Sinks.EmitResult result = sink.tryEmitNext(new PublishedEvent(normalized, payloadJson));
        if (result == Sinks.EmitResult.FAIL_ZERO_SUBSCRIBER
                && properties.bugs().enabled()
                && properties.bugs().wsSubscribeRace()) {
            log.warn("Dropped realtime event on {} ({}): client not yet subscribed (ws-subscribe-race)",
                    normalized, result);
        } else if (result.isFailure() && result != Sinks.EmitResult.FAIL_ZERO_SUBSCRIBER) {
            log.warn("Failed to emit realtime event to channel {}: {}", normalized, result);
        }
    }

    public Flux<PublishedEvent> subscribe(String channel) {
        String normalized = normalizeChannel(channel);
        return sink.asFlux()
                .filter(event -> event.channel().equals(normalized));
    }
}
