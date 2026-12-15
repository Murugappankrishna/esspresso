package space.murugappan.esspresso.api.dto;

public record EventConfigRequest(
        String eventName,
        Boolean storeOpen,
        String openingTime,
        String closingTime,
        Integer maxOrdersPerAttendee
) {
}
