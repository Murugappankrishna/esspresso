package space.murugappan.esspresso.realtime;

public record PublishedEvent(
        String channel,
        String payloadJson
) {
}
