package space.murugappan.esspresso.workflow;

import org.springframework.stereotype.Service;
import space.murugappan.esspresso.api.dto.EventConfigRequest;
import space.murugappan.esspresso.api.exception.InvalidRequestException;
import space.murugappan.esspresso.api.exception.ResourceNotFoundException;
import space.murugappan.esspresso.model.EventConfig;
import space.murugappan.esspresso.model.StoreEventMessage;
import space.murugappan.esspresso.realtime.RealtimeEventBroker;
import space.murugappan.esspresso.repository.EventConfigRepository;

import java.time.Instant;
import java.util.Map;

@Service
public class StoreConfigService {

    private final EventConfigRepository eventConfigRepository;
    private final RealtimeEventBroker eventBroker;

    public StoreConfigService(
            EventConfigRepository eventConfigRepository,
            RealtimeEventBroker eventBroker
    ) {
        this.eventConfigRepository = eventConfigRepository;
        this.eventBroker = eventBroker;
    }

    public EventConfig getConfig(String eventId) {
        return eventConfigRepository.findById(eventId)
                .orElseThrow(() -> new ResourceNotFoundException("Event configuration not found: " + eventId));
    }

    public EventConfig upsertConfig(String eventId, EventConfigRequest request) {
        if (eventId == null || eventId.isBlank()) {
            throw new InvalidRequestException("eventId is required");
        }
        if (request == null) {
            throw new InvalidRequestException("Request body is required");
        }

        Instant now = Instant.now();
        EventConfig existing = eventConfigRepository.findById(eventId).orElse(null);

        String eventName = request.eventName() != null && !request.eventName().isBlank()
                ? request.eventName()
                : (existing != null ? existing.eventName() : eventId);
        boolean storeOpen = request.storeOpen() != null
                ? request.storeOpen()
                : (existing == null || existing.storeOpen());
        String openingTime = request.openingTime() != null
                ? request.openingTime()
                : (existing != null ? existing.openingTime() : "08:00");
        String closingTime = request.closingTime() != null
                ? request.closingTime()
                : (existing != null ? existing.closingTime() : "18:00");
        int maxOrders = request.maxOrdersPerAttendee() != null
                ? request.maxOrdersPerAttendee()
                : (existing != null ? existing.maxOrdersPerAttendee() : 3);
        Instant createdAt = existing != null ? existing.createdAt() : now;

        EventConfig config = new EventConfig(
                eventId,
                eventName,
                storeOpen,
                openingTime,
                closingTime,
                maxOrders,
                createdAt,
                now
        );
        return eventConfigRepository.upsert(config);
    }

    public void updateStoreStatus(String eventId, Boolean storeOpen) {
        if (eventId == null || eventId.isBlank()) {
            throw new InvalidRequestException("eventId is required");
        }
        if (storeOpen == null) {
            throw new InvalidRequestException("storeOpen is required");
        }

        Instant now = Instant.now();
        boolean updated = eventConfigRepository.updateStoreOpen(eventId, storeOpen, now);
        if (!updated) {
            throw new ResourceNotFoundException("Event configuration not found: " + eventId);
        }

        StoreEventMessage eventMessage = new StoreEventMessage(
                "STORE_STATUS_CHANGED",
                eventId,
                now,
                Map.of("storeOpen", storeOpen)
        );
        eventBroker.publish("/coffee-ordering/store/" + eventId, eventMessage);
    }
}
