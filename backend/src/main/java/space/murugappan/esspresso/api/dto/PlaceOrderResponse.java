package space.murugappan.esspresso.api.dto;

import space.murugappan.esspresso.model.OrderStatus;

public record PlaceOrderResponse(
        String orderId,
        OrderStatus status,
        String message
) {
}
