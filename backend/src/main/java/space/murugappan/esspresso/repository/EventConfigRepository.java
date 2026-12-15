package space.murugappan.esspresso.repository;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import space.murugappan.esspresso.model.EventConfig;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;

@Repository
public class EventConfigRepository {

    private final JdbcClient jdbcClient;

    public EventConfigRepository(JdbcClient jdbcClient) {
        this.jdbcClient = jdbcClient;
    }

    public Optional<EventConfig> findById(String eventId) {
        return jdbcClient.sql("""
                SELECT event_id, event_name, store_open, opening_time, closing_time,
                       max_orders_per_attendee, created_at, updated_at
                FROM event_config
                WHERE event_id = :eventId
                """)
                .param("eventId", eventId)
                .query(this::mapRow)
                .optional();
    }

    public EventConfig upsert(EventConfig config) {
        int updated = jdbcClient.sql("""
                UPDATE event_config
                SET event_name = :eventName,
                    store_open = :storeOpen,
                    opening_time = :openingTime,
                    closing_time = :closingTime,
                    max_orders_per_attendee = :maxOrdersPerAttendee,
                    updated_at = :updatedAt
                WHERE event_id = :eventId
                """)
                .param("eventId", config.eventId())
                .param("eventName", config.eventName())
                .param("storeOpen", config.storeOpen())
                .param("openingTime", config.openingTime())
                .param("closingTime", config.closingTime())
                .param("maxOrdersPerAttendee", config.maxOrdersPerAttendee())
                .param("updatedAt", Timestamp.from(config.updatedAt()))
                .update();

        if (updated == 0) {
            jdbcClient.sql("""
                    INSERT INTO event_config (
                        event_id, event_name, store_open, opening_time, closing_time,
                        max_orders_per_attendee, created_at, updated_at
                    ) VALUES (
                        :eventId, :eventName, :storeOpen, :openingTime, :closingTime,
                        :maxOrdersPerAttendee, :createdAt, :updatedAt
                    )
                    """)
                    .param("eventId", config.eventId())
                    .param("eventName", config.eventName())
                    .param("storeOpen", config.storeOpen())
                    .param("openingTime", config.openingTime())
                    .param("closingTime", config.closingTime())
                    .param("maxOrdersPerAttendee", config.maxOrdersPerAttendee())
                    .param("createdAt", Timestamp.from(config.createdAt()))
                    .param("updatedAt", Timestamp.from(config.updatedAt()))
                    .update();
        }
        return findById(config.eventId()).orElse(config);
    }

    public boolean updateStoreOpen(String eventId, boolean storeOpen, Instant updatedAt) {
        int rows = jdbcClient.sql("""
                UPDATE event_config
                SET store_open = :storeOpen,
                    updated_at = :updatedAt
                WHERE event_id = :eventId
                """)
                .param("eventId", eventId)
                .param("storeOpen", storeOpen)
                .param("updatedAt", Timestamp.from(updatedAt))
                .update();
        return rows > 0;
    }

    private EventConfig mapRow(ResultSet rs, int rowNum) throws SQLException {
        return new EventConfig(
                rs.getString("event_id"),
                rs.getString("event_name"),
                rs.getBoolean("store_open"),
                rs.getString("opening_time"),
                rs.getString("closing_time"),
                rs.getInt("max_orders_per_attendee"),
                toInstant(rs.getTimestamp("created_at")),
                toInstant(rs.getTimestamp("updated_at"))
        );
    }

    private static Instant toInstant(Timestamp ts) {
        return ts != null ? ts.toInstant() : null;
    }
}
