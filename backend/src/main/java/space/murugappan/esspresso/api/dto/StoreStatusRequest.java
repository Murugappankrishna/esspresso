package space.murugappan.esspresso.api.dto;

public record StoreStatusRequest(
        String eventId,
        Boolean storeOpen
) {
}
