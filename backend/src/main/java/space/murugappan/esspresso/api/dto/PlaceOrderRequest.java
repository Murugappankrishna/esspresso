package space.murugappan.esspresso.api.dto;

import space.murugappan.esspresso.model.OrderDetails;

public record PlaceOrderRequest(
        String orderId,
        String attendeeId,
        String eventId,
        OrderDetails orderDetails,
        String timestamp
) {
}
