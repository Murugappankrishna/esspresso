package space.murugappan.esspresso.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;
import space.murugappan.esspresso.model.EventConfig;
import space.murugappan.esspresso.repository.EventConfigRepository;

import java.time.Instant;

@Component
public class EventConfigSeeder implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(EventConfigSeeder.class);

    private final EsspressoProperties properties;
    private final EventConfigRepository eventConfigRepository;

    public EventConfigSeeder(
            EsspressoProperties properties,
            EventConfigRepository eventConfigRepository
    ) {
        this.properties = properties;
        this.eventConfigRepository = eventConfigRepository;
    }

    @Override
    public void run(ApplicationArguments args) {
        EsspressoProperties.DefaultEvent defaults = properties.defaultEvent();
        if (!defaults.seedEnabled()) {
            return;
        }

        if (eventConfigRepository.findById(defaults.eventId()).isEmpty()) {
            Instant now = Instant.now();
            EventConfig config = new EventConfig(
                    defaults.eventId(),
                    defaults.eventName(),
                    defaults.storeOpen(),
                    "08:00",
                    "18:00",
                    defaults.maxOrdersPerAttendee(),
                    now,
                    now
            );
            eventConfigRepository.upsert(config);
            log.info("Seeded default event configuration: eventId={}, storeOpen={}, maxOrdersPerAttendee={}",
                    config.eventId(), config.storeOpen(), config.maxOrdersPerAttendee());
        }
    }
}
