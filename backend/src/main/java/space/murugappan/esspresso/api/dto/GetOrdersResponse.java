package space.murugappan.esspresso.api.dto;

import space.murugappan.esspresso.model.OrderRecord;

import java.util.List;

public record GetOrdersResponse(
        List<OrderRecord> orders,
        int count
) {
}
