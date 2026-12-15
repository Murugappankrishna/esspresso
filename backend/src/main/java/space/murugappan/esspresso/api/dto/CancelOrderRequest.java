package space.murugappan.esspresso.api.dto;

public record CancelOrderRequest(
        String reason,
        String cancelledBy
) {
}
