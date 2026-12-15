package space.murugappan.esspresso;

import io.micrometer.observation.ObservationRegistry;
import io.opentelemetry.api.OpenTelemetry;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import space.murugappan.esspresso.model.EventConfig;
import space.murugappan.esspresso.repository.EventConfigRepository;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
class EsspressoApplicationTests {

    @Autowired
    private EventConfigRepository eventConfigRepository;

    @Autowired
    private ObservationRegistry observationRegistry;

    @Autowired
    private OpenTelemetry openTelemetry;

    @Test
    void contextLoadsAndDefaultCoffeeShopConfigIsSeeded() {
        Optional<EventConfig> configOpt = eventConfigRepository.findById("coffee-shop");
        assertThat(configOpt).isPresent();
        EventConfig config = configOpt.get();
        assertThat(config.eventId()).isEqualTo("coffee-shop");
        assertThat(config.eventName()).isEqualTo("Coffee Shop");
        assertThat(config.storeOpen()).isTrue();
        assertThat(config.maxOrdersPerAttendee()).isEqualTo(3);

        assertThat(observationRegistry).isNotNull();
        assertThat(openTelemetry).isNotNull();
        assertThat(openTelemetry).isNotSameAs(OpenTelemetry.noop());
    }
}
