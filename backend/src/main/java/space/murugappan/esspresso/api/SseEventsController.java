package space.murugappan.esspresso.api;

import org.springframework.http.MediaType;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Flux;
import space.murugappan.esspresso.realtime.RealtimeEventBroker;

@RestController
public class SseEventsController {

    private final RealtimeEventBroker realtimeEventBroker;

    public SseEventsController(RealtimeEventBroker realtimeEventBroker) {
        this.realtimeEventBroker = realtimeEventBroker;
    }

    @GetMapping(value = "/events/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public Flux<ServerSentEvent<String>> streamEvents(@RequestParam String channel) {
        return realtimeEventBroker.subscribe(channel)
                .map(event -> ServerSentEvent.<String>builder(event.payloadJson())
                        .event("message")
                        .build());
    }
}
