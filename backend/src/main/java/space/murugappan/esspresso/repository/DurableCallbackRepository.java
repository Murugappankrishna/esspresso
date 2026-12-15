package space.murugappan.esspresso.repository;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import space.murugappan.esspresso.model.CallbackStatus;
import space.murugappan.esspresso.model.DurableCallback;
import space.murugappan.esspresso.model.OrderPhase;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Repository
public class DurableCallbackRepository {

    private final JdbcClient jdbcClient;

    public DurableCallbackRepository(JdbcClient jdbcClient) {
        this.jdbcClient = jdbcClient;
    }

    public void insert(DurableCallback callback) {
        jdbcClient.sql("""
                INSERT INTO durable_callbacks (
                    callback_id, order_id, phase, status, payload_json,
                    expires_at, created_at, resolved_at
                ) VALUES (
                    :callbackId, :orderId, :phase, :status, :payloadJson,
                    :expiresAt, :createdAt, :resolvedAt
                )
                """)
                .param("callbackId", callback.callbackId())
                .param("orderId", callback.orderId())
                .param("phase", callback.phase().name())
                .param("status", callback.status().name())
                .param("payloadJson", callback.payloadJson())
                .param("expiresAt", Timestamp.from(callback.expiresAt()))
                .param("createdAt", Timestamp.from(callback.createdAt()))
                .param("resolvedAt", callback.resolvedAt() != null ? Timestamp.from(callback.resolvedAt()) : null)
                .update();
    }

    public Optional<DurableCallback> findById(String callbackId) {
        return jdbcClient.sql("""
                SELECT callback_id, order_id, phase, status, payload_json,
                       expires_at, created_at, resolved_at
                FROM durable_callbacks
                WHERE callback_id = :callbackId
                """)
                .param("callbackId", callbackId)
                .query(this::mapRow)
                .optional();
    }

    public boolean resolveCallbackAtomically(
            String callbackId,
            CallbackStatus newStatus,
            String payloadJson,
            Instant resolvedAt
    ) {
        int updated = jdbcClient.sql("""
                UPDATE durable_callbacks
                SET status = :newStatus,
                    payload_json = :payloadJson,
                    resolved_at = :resolvedAt
                WHERE callback_id = :callbackId
                  AND status = 'PENDING'
                """)
                .param("callbackId", callbackId)
                .param("newStatus", newStatus.name())
                .param("payloadJson", payloadJson)
                .param("resolvedAt", Timestamp.from(resolvedAt))
                .update();
        return updated == 1;
    }

    public List<DurableCallback> findExpiredPendingCallbacks(Instant now) {
        return jdbcClient.sql("""
                SELECT callback_id, order_id, phase, status, payload_json,
                       expires_at, created_at, resolved_at
                FROM durable_callbacks
                WHERE status = 'PENDING'
                  AND expires_at <= :now
                ORDER BY expires_at ASC
                """)
                .param("now", Timestamp.from(now))
                .query(this::mapRow)
                .list();
    }

    private DurableCallback mapRow(ResultSet rs, int rowNum) throws SQLException {
        Timestamp resolvedTs = rs.getTimestamp("resolved_at");
        return new DurableCallback(
                rs.getString("callback_id"),
                rs.getString("order_id"),
                OrderPhase.valueOf(rs.getString("phase")),
                CallbackStatus.valueOf(rs.getString("status")),
                rs.getString("payload_json"),
                rs.getTimestamp("expires_at").toInstant(),
                rs.getTimestamp("created_at").toInstant(),
                resolvedTs != null ? resolvedTs.toInstant() : null
        );
    }
}
