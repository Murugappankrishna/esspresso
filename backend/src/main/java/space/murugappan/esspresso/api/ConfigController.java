package space.murugappan.esspresso.api;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import space.murugappan.esspresso.api.dto.ActionResponse;
import space.murugappan.esspresso.api.dto.EventConfigRequest;
import space.murugappan.esspresso.api.dto.StoreStatusRequest;
import space.murugappan.esspresso.model.EventConfig;
import space.murugappan.esspresso.workflow.StoreConfigService;

@RestController
public class ConfigController {

    private final StoreConfigService storeConfigService;

    public ConfigController(StoreConfigService storeConfigService) {
        this.storeConfigService = storeConfigService;
    }

    @GetMapping("/config/{eventId}")
    public Mono<EventConfig> getConfig(@PathVariable String eventId) {
        return Mono.fromCallable(() -> storeConfigService.getConfig(eventId))
                .subscribeOn(Schedulers.boundedElastic());
    }

    @PutMapping("/config/{eventId}")
    public Mono<EventConfig> upsertConfig(
            @PathVariable String eventId,
            @RequestBody(required = false) EventConfigRequest request
    ) {
        return Mono.fromCallable(() -> storeConfigService.upsertConfig(eventId, request))
                .subscribeOn(Schedulers.boundedElastic());
    }

    @PostMapping("/store/status")
    public Mono<ActionResponse> updateStoreStatus(
            @RequestBody(required = false) StoreStatusRequest req
    ) {
        return Mono.fromCallable(() -> {
            String eventId = req != null ? req.eventId() : null;
            Boolean storeOpen = req != null ? req.storeOpen() : null;
            storeConfigService.updateStoreStatus(eventId, storeOpen);
            return new ActionResponse(true, "Store status updated");
        }).subscribeOn(Schedulers.boundedElastic());
    }
}
