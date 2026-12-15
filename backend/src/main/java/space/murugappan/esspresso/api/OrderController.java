package space.murugappan.esspresso.api;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import space.murugappan.esspresso.api.dto.AcceptOrderRequest;
import space.murugappan.esspresso.api.dto.ActionResponse;
import space.murugappan.esspresso.api.dto.CancelOrderRequest;
import space.murugappan.esspresso.api.dto.CompleteOrderRequest;
import space.murugappan.esspresso.api.dto.GetOrdersResponse;
import space.murugappan.esspresso.api.dto.OrderCountResponse;
import space.murugappan.esspresso.api.dto.PlaceOrderRequest;
import space.murugappan.esspresso.api.dto.PlaceOrderResponse;
import space.murugappan.esspresso.api.exception.InvalidRequestException;
import space.murugappan.esspresso.api.exception.ResourceNotFoundException;
import space.murugappan.esspresso.model.CallbackAction;
import space.murugappan.esspresso.model.OrderRecord;
import space.murugappan.esspresso.model.OrderStatus;
import space.murugappan.esspresso.repository.OrderRepository;
import space.murugappan.esspresso.workflow.OrderWorkflowService;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

@RestController
public class OrderController {

    private final OrderWorkflowService orderWorkflowService;
    private final OrderRepository orderRepository;

    public OrderController(
            OrderWorkflowService orderWorkflowService,
            OrderRepository orderRepository
    ) {
        this.orderWorkflowService = orderWorkflowService;
        this.orderRepository = orderRepository;
    }

    @PostMapping("/orders")
    public Mono<ResponseEntity<PlaceOrderResponse>> placeOrder(
            @RequestBody(required = false) PlaceOrderRequest request
    ) {
        return Mono.fromCallable(() -> {
            PlaceOrderResponse response = orderWorkflowService.placeOrder(request);
            return ResponseEntity.status(HttpStatus.ACCEPTED).body(response);
        }).subscribeOn(Schedulers.boundedElastic());
    }

    @GetMapping("/orders")
    public Mono<GetOrdersResponse> getOrders(
            @RequestParam(required = false) String eventId,
            @RequestParam(required = false) String status,
            @RequestParam(defaultValue = "100") int limit
    ) {
        return Mono.fromCallable(() -> {
            List<OrderStatus> statuses = parseStatuses(status);
            int clampedLimit = Math.max(1, Math.min(limit, 500));
            List<OrderRecord> orders = orderRepository.findOrders(eventId, statuses, clampedLimit);
            return new GetOrdersResponse(orders, orders.size());
        }).subscribeOn(Schedulers.boundedElastic());
    }

    @GetMapping("/orders/count")
    public Mono<OrderCountResponse> getOrderCount(
            @RequestParam String attendeeId,
            @RequestParam String eventId
    ) {
        return Mono.fromCallable(() -> {
            if (attendeeId == null || attendeeId.isBlank()) {
                throw new InvalidRequestException("attendeeId is required");
            }
            if (eventId == null || eventId.isBlank()) {
                throw new InvalidRequestException("eventId is required");
            }
            LocalDate todayUtc = LocalDate.now(ZoneOffset.UTC);
            Instant fromInclusive = todayUtc.atStartOfDay().toInstant(ZoneOffset.UTC);
            Instant toExclusive = todayUtc.plusDays(1).atStartOfDay().toInstant(ZoneOffset.UTC);
            long count = orderRepository.countCompletedOrdersInRange(
                    attendeeId.trim(), eventId.trim(), fromInclusive, toExclusive);
            return new OrderCountResponse(count);
        }).subscribeOn(Schedulers.boundedElastic());
    }

    @GetMapping("/orders/{orderId}")
    public Mono<OrderRecord> getOrder(@PathVariable String orderId) {
        return Mono.fromCallable(() -> orderRepository.findById(orderId)
                .orElseThrow(() -> new ResourceNotFoundException("Order not found: " + orderId))
        ).subscribeOn(Schedulers.boundedElastic());
    }

    @PostMapping("/orders/{orderId}/cancel")
    public Mono<ActionResponse> cancelOrder(
            @PathVariable String orderId,
            @RequestBody(required = false) CancelOrderRequest request
    ) {
        return Mono.fromCallable(() -> {
            String reason = request != null ? request.reason() : null;
            String cancelledBy = request != null ? request.cancelledBy() : null;
            orderWorkflowService.handleCallback(orderId, CallbackAction.CANCEL, null, reason, cancelledBy);
            return new ActionResponse(true, "Cancellation request submitted");
        }).subscribeOn(Schedulers.boundedElastic());
    }

    @PostMapping("/barista/accept/{orderId}")
    public Mono<ActionResponse> acceptOrder(
            @PathVariable String orderId,
            @RequestBody(required = false) AcceptOrderRequest request
    ) {
        return Mono.fromCallable(() -> {
            String baristaId = request != null ? request.baristaId() : null;
            orderWorkflowService.handleCallback(orderId, CallbackAction.ACCEPT, baristaId, null, null);
            return new ActionResponse(true, "Order accepted");
        }).subscribeOn(Schedulers.boundedElastic());
    }

    @PostMapping("/barista/complete/{orderId}")
    public Mono<ActionResponse> completeOrder(
            @PathVariable String orderId,
            @RequestBody(required = false) CompleteOrderRequest request
    ) {
        return Mono.fromCallable(() -> {
            String baristaId = request != null ? request.baristaId() : null;
            orderWorkflowService.handleCallback(orderId, CallbackAction.COMPLETE, baristaId, null, null);
            return new ActionResponse(true, "Order completed");
        }).subscribeOn(Schedulers.boundedElastic());
    }

    private static List<OrderStatus> parseStatuses(String statusParam) {
        if (statusParam == null || statusParam.isBlank()) {
            return List.of();
        }
        String[] tokens = statusParam.split(",");
        List<OrderStatus> statuses = new ArrayList<>();
        for (String raw : tokens) {
            String trimmed = raw.trim();
            if (trimmed.isEmpty()) {
                continue;
            }
            try {
                statuses.add(OrderStatus.valueOf(trimmed.toUpperCase(Locale.ROOT)));
            } catch (IllegalArgumentException ex) {
                throw new InvalidRequestException("Invalid order status: " + trimmed);
            }
        }
        return statuses;
    }
}
