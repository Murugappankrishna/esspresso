package space.murugappan.esspresso.repository;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import space.murugappan.esspresso.model.ExecutionEvent;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

@Repository
public class ExecutionEventRepository {

    private final JdbcClient jdbcClient;
    private final ConcurrentHashMap<String, Object> orderLocks = new ConcurrentHashMap<>();

    public ExecutionEventRepository(JdbcClient jdbcClient) {
        this.jdbcClient = jdbcClient;
    }

    public void appendEvent(
            String orderId,
            String executionId,
            String eventType,
            String subType,
            String name,
            Instant eventTimestamp,
            String detailsJson
    ) {
        Object lock = orderLocks.computeIfAbsent(orderId, k -> new Object());
        synchronized (lock) {
            Integer nextSeq = jdbcClient.sql("""
                    SELECT COALESCE(MAX(event_seq), 0) + 1
                    FROM execution_events
                    WHERE order_id = :orderId
                    """)
                    .param("orderId", orderId)
                    .query(Integer.class)
                    .single();

            int eventSeq = nextSeq != null ? nextSeq : 1;

            jdbcClient.sql("""
                    INSERT INTO execution_events (
                        order_id, execution_id, event_seq, event_type,
                        sub_type, name, event_timestamp, details_json
                    ) VALUES (
                        :orderId, :executionId, :eventSeq, :eventType,
                        :subType, :name, :eventTimestamp, :detailsJson
                    )
                    """)
                    .param("orderId", orderId)
                    .param("executionId", executionId)
                    .param("eventSeq", eventSeq)
                    .param("eventType", eventType)
                    .param("subType", subType)
                    .param("name", name)
                    .param("eventTimestamp", Timestamp.from(eventTimestamp))
                    .param("detailsJson", detailsJson)
                    .update();
        }
    }

    public List<ExecutionEvent> findByOrderId(String orderId) {
        return jdbcClient.sql("""
                SELECT id, order_id, execution_id, event_seq, event_type,
                       sub_type, name, event_timestamp, details_json
                FROM execution_events
                WHERE order_id = :orderId
                ORDER BY event_seq ASC
                """)
                .param("orderId", orderId)
                .query(this::mapRow)
                .list();
    }

    public List<ExecutionEvent> findByExecutionId(String executionId) {
        return jdbcClient.sql("""
                SELECT id, order_id, execution_id, event_seq, event_type,
                       sub_type, name, event_timestamp, details_json
                FROM execution_events
                WHERE execution_id = :executionId
                ORDER BY event_seq ASC
                """)
                .param("executionId", executionId)
                .query(this::mapRow)
                .list();
    }

    private ExecutionEvent mapRow(ResultSet rs, int rowNum) throws SQLException {
        return new ExecutionEvent(
                rs.getLong("id"),
                rs.getString("order_id"),
                rs.getString("execution_id"),
                rs.getInt("event_seq"),
                rs.getString("event_type"),
                rs.getString("sub_type"),
                rs.getString("name"),
                rs.getTimestamp("event_timestamp").toInstant(),
                rs.getString("details_json")
        );
    }
}
