package space.murugappan.esspresso.repository;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import space.murugappan.esspresso.model.CallbackIds;
import space.murugappan.esspresso.model.OrderDetails;
import space.murugappan.esspresso.model.OrderPhase;
import space.murugappan.esspresso.model.OrderRecord;
import space.murugappan.esspresso.model.OrderStatus;
import space.murugappan.esspresso.model.OrderTimestamps;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Repository
public class OrderRepository {

    private static final TypeReference<List<String>> STRING_LIST_TYPE = new TypeReference<>() {};

    private final JdbcClient jdbcClient;
    private final JsonMapper jsonMapper;

    public OrderRepository(JdbcClient jdbcClient, JsonMapper jsonMapper) {
        this.jdbcClient = jdbcClient;
        this.jsonMapper = jsonMapper;
    }

    public void insert(OrderRecord order) {
        String customizationsJson = serializeCustomizations(order.orderDetails().customizations());
        jdbcClient.sql("""
                INSERT INTO orders (
                    order_id, attendee_id, event_id, status, drink_type, size, customizations,
                    execution_id, current_phase, acceptance_callback_id, completion_callback_id,
                    active_callback_id, placed_at, queued_at, accepted_at, completed_at, cancelled_at,
                    cancellation_reason, cancelled_by, barista_id, created_at, updated_at
                ) VALUES (
                    :orderId, :attendeeId, :eventId, :status, :drinkType, :size, :customizations,
                    :executionId, :currentPhase, :acceptanceCallbackId, :completionCallbackId,
                    :activeCallbackId, :placedAt, :queuedAt, :acceptedAt, :completedAt, :cancelledAt,
                    :cancellationReason, :cancelledBy, :baristaId, :createdAt, :updatedAt
                )
                """)
                .param("orderId", order.orderId())
                .param("attendeeId", order.attendeeId())
                .param("eventId", order.eventId())
                .param("status", order.status().name())
                .param("drinkType", order.orderDetails().drinkType())
                .param("size", order.orderDetails().size())
                .param("customizations", customizationsJson)
                .param("executionId", order.executionArn())
                .param("currentPhase", order.currentPhase() != null ? order.currentPhase().name() : null)
                .param("acceptanceCallbackId", order.callbackIds() != null ? order.callbackIds().acceptance() : null)
                .param("completionCallbackId", order.callbackIds() != null ? order.callbackIds().completion() : null)
                .param("activeCallbackId", order.activeCallbackId())
                .param("placedAt", toTimestamp(order.timestamps() != null ? order.timestamps().placed() : order.createdAt()))
                .param("queuedAt", toTimestamp(order.timestamps() != null ? order.timestamps().queued() : null))
                .param("acceptedAt", toTimestamp(order.timestamps() != null ? order.timestamps().accepted() : null))
                .param("completedAt", toTimestamp(order.timestamps() != null ? order.timestamps().completed() : null))
                .param("cancelledAt", toTimestamp(order.timestamps() != null ? order.timestamps().cancelled() : null))
                .param("cancellationReason", order.cancellationReason())
                .param("cancelledBy", order.cancelledBy())
                .param("baristaId", order.baristaId())
                .param("createdAt", Timestamp.from(order.createdAt()))
                .param("updatedAt", Timestamp.from(order.updatedAt()))
                .update();
    }

    public Optional<OrderRecord> findById(String orderId) {
        return jdbcClient.sql("""
                SELECT order_id, attendee_id, event_id, status, drink_type, size, customizations,
                       execution_id, current_phase, acceptance_callback_id, completion_callback_id,
                       active_callback_id, placed_at, queued_at, accepted_at, completed_at, cancelled_at,
                       cancellation_reason, cancelled_by, barista_id, created_at, updated_at
                FROM orders
                WHERE order_id = :orderId
                """)
                .param("orderId", orderId)
                .query(this::mapRow)
                .optional();
    }

    public List<OrderRecord> findByAttendeeAndEventExcludingOrder(String attendeeId, String eventId, String excludeOrderId) {
        return jdbcClient.sql("""
                SELECT order_id, attendee_id, event_id, status, drink_type, size, customizations,
                       execution_id, current_phase, acceptance_callback_id, completion_callback_id,
                       active_callback_id, placed_at, queued_at, accepted_at, completed_at, cancelled_at,
                       cancellation_reason, cancelled_by, barista_id, created_at, updated_at
                FROM orders
                WHERE attendee_id = :attendeeId
                  AND event_id = :eventId
                  AND order_id <> :excludeOrderId
                ORDER BY created_at DESC
                """)
                .param("attendeeId", attendeeId)
                .param("eventId", eventId)
                .param("excludeOrderId", excludeOrderId)
                .query(this::mapRow)
                .list();
    }

    public List<OrderRecord> findOrders(String eventId, List<OrderStatus> statuses, int limit) {
        boolean hasEventId = eventId != null && !eventId.isBlank();
        List<OrderStatus> effectiveStatuses = statuses;
        if (!hasEventId && (effectiveStatuses == null || effectiveStatuses.isEmpty())) {
            effectiveStatuses = List.of(OrderStatus.QUEUED);
        }

        StringBuilder sql = new StringBuilder("""
                SELECT order_id, attendee_id, event_id, status, drink_type, size, customizations,
                       execution_id, current_phase, acceptance_callback_id, completion_callback_id,
                       active_callback_id, placed_at, queued_at, accepted_at, completed_at, cancelled_at,
                       cancellation_reason, cancelled_by, barista_id, created_at, updated_at
                FROM orders
                """);

        List<String> conditions = new ArrayList<>();
        Map<String, Object> params = new LinkedHashMap<>();

        if (hasEventId) {
            conditions.add("event_id = :eventId");
            params.put("eventId", eventId);
        }

        if (effectiveStatuses != null && !effectiveStatuses.isEmpty()) {
            List<String> placeholders = new ArrayList<>();
            for (int i = 0; i < effectiveStatuses.size(); i++) {
                String paramName = "status_" + i;
                placeholders.add(":" + paramName);
                params.put(paramName, effectiveStatuses.get(i).name());
            }
            conditions.add("status IN (" + String.join(", ", placeholders) + ")");
        }

        if (!conditions.isEmpty()) {
            sql.append(" WHERE ").append(String.join(" AND ", conditions));
        }

        sql.append(" ORDER BY created_at DESC LIMIT :limit");
        params.put("limit", Math.max(1, limit));

        JdbcClient.StatementSpec spec = jdbcClient.sql(sql.toString());
        for (Map.Entry<String, Object> entry : params.entrySet()) {
            spec = spec.param(entry.getKey(), entry.getValue());
        }
        return spec.query(this::mapRow).list();
    }

    public long countCompletedOrdersInRange(String attendeeId, String eventId, Instant fromInclusive, Instant toExclusive) {
        Long count = jdbcClient.sql("""
                SELECT COUNT(*)
                FROM orders
                WHERE attendee_id = :attendeeId
                  AND event_id = :eventId
                  AND status = 'COMPLETED'
                  AND created_at >= :fromInclusive
                  AND created_at < :toExclusive
                """)
                .param("attendeeId", attendeeId)
                .param("eventId", eventId)
                .param("fromInclusive", Timestamp.from(fromInclusive))
                .param("toExclusive", Timestamp.from(toExclusive))
                .query(Long.class)
                .single();
        return count != null ? count : 0L;
    }

    public void updateStatusQueued(String orderId, Instant queuedAt) {
        Timestamp ts = Timestamp.from(queuedAt);
        jdbcClient.sql("""
                UPDATE orders
                SET status = 'QUEUED',
                    queued_at = :ts,
                    updated_at = :ts
                WHERE order_id = :orderId
                """)
                .param("orderId", orderId)
                .param("ts", ts)
                .update();
    }

    public void updatePhaseAndAcceptanceCallback(String orderId, String callbackId, Instant updatedAt) {
        jdbcClient.sql("""
                UPDATE orders
                SET current_phase = 'WAITING_ACCEPTANCE',
                    acceptance_callback_id = :callbackId,
                    active_callback_id = :callbackId,
                    updated_at = :updatedAt
                WHERE order_id = :orderId
                """)
                .param("orderId", orderId)
                .param("callbackId", callbackId)
                .param("updatedAt", Timestamp.from(updatedAt))
                .update();
    }

    public void updateStatusAccepted(String orderId, String baristaId, Instant acceptedAt) {
        Timestamp ts = Timestamp.from(acceptedAt);
        jdbcClient.sql("""
                UPDATE orders
                SET status = 'ACCEPTED',
                    barista_id = :baristaId,
                    accepted_at = :ts,
                    updated_at = :ts
                WHERE order_id = :orderId
                """)
                .param("orderId", orderId)
                .param("baristaId", baristaId != null && !baristaId.isBlank() ? baristaId : "unknown")
                .param("ts", ts)
                .update();
    }

    public void updatePhaseAndCompletionCallback(String orderId, String callbackId, Instant updatedAt) {
        jdbcClient.sql("""
                UPDATE orders
                SET current_phase = 'WAITING_COMPLETION',
                    completion_callback_id = :callbackId,
                    active_callback_id = :callbackId,
                    updated_at = :updatedAt
                WHERE order_id = :orderId
                """)
                .param("orderId", orderId)
                .param("callbackId", callbackId)
                .param("updatedAt", Timestamp.from(updatedAt))
                .update();
    }

    public void updateStatusCompleted(String orderId, String baristaId, Instant completedAt) {
        Timestamp ts = Timestamp.from(completedAt);
        jdbcClient.sql("""
                UPDATE orders
                SET status = 'COMPLETED',
                    current_phase = 'COMPLETED',
                    active_callback_id = NULL,
                    barista_id = COALESCE(:baristaId, barista_id),
                    completed_at = :ts,
                    updated_at = :ts
                WHERE order_id = :orderId
                """)
                .param("orderId", orderId)
                .param("baristaId", baristaId)
                .param("ts", ts)
                .update();
    }

    public void updateStatusCancelled(String orderId, String reason, String cancelledBy, Instant cancelledAt) {
        Timestamp ts = Timestamp.from(cancelledAt);
        jdbcClient.sql("""
                UPDATE orders
                SET status = 'CANCELLED',
                    current_phase = 'CANCELLED',
                    active_callback_id = NULL,
                    cancellation_reason = :reason,
                    cancelled_by = :cancelledBy,
                    cancelled_at = :ts,
                    updated_at = :ts
                WHERE order_id = :orderId
                """)
                .param("orderId", orderId)
                .param("reason", reason)
                .param("cancelledBy", cancelledBy)
                .param("ts", ts)
                .update();
    }

    private OrderRecord mapRow(ResultSet rs, int rowNum) throws SQLException {
        List<String> customizations = deserializeCustomizations(rs.getString("customizations"));
        OrderDetails details = new OrderDetails(
                rs.getString("drink_type"),
                rs.getString("size"),
                customizations
        );

        String currentPhaseStr = rs.getString("current_phase");
        OrderPhase currentPhase = currentPhaseStr != null ? OrderPhase.valueOf(currentPhaseStr) : null;

        String acceptanceCb = rs.getString("acceptance_callback_id");
        String completionCb = rs.getString("completion_callback_id");
        CallbackIds callbackIds = (acceptanceCb != null || completionCb != null)
                ? new CallbackIds(acceptanceCb, completionCb)
                : null;

        OrderTimestamps timestamps = new OrderTimestamps(
                toInstant(rs.getTimestamp("placed_at")),
                toInstant(rs.getTimestamp("queued_at")),
                toInstant(rs.getTimestamp("accepted_at")),
                toInstant(rs.getTimestamp("completed_at")),
                toInstant(rs.getTimestamp("cancelled_at"))
        );

        return new OrderRecord(
                rs.getString("order_id"),
                rs.getString("attendee_id"),
                rs.getString("event_id"),
                OrderStatus.valueOf(rs.getString("status")),
                details,
                rs.getString("execution_id"),
                currentPhase,
                callbackIds,
                rs.getString("active_callback_id"),
                timestamps,
                rs.getString("cancellation_reason"),
                rs.getString("cancelled_by"),
                rs.getString("barista_id"),
                toInstant(rs.getTimestamp("created_at")),
                toInstant(rs.getTimestamp("updated_at"))
        );
    }

    private String serializeCustomizations(List<String> customizations) {
        if (customizations == null || customizations.isEmpty()) {
            return null;
        }
        return jsonMapper.writeValueAsString(customizations);
    }

    private List<String> deserializeCustomizations(String json) {
        if (json == null || json.isBlank()) {
            return null;
        }
        return jsonMapper.readValue(json, STRING_LIST_TYPE);
    }

    private static Timestamp toTimestamp(Instant instant) {
        return instant != null ? Timestamp.from(instant) : null;
    }

    private static Instant toInstant(Timestamp ts) {
        return ts != null ? ts.toInstant() : null;
    }
}
