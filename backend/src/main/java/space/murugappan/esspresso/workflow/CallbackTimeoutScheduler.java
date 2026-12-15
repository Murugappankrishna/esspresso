package space.murugappan.esspresso.workflow;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import space.murugappan.esspresso.model.DurableCallback;
import space.murugappan.esspresso.repository.DurableCallbackRepository;

import java.time.Instant;
import java.util.List;

@Component
public class CallbackTimeoutScheduler {

    private static final Logger log = LoggerFactory.getLogger(CallbackTimeoutScheduler.class);

    private final DurableCallbackRepository durableCallbackRepository;
    private final OrderWorkflowService orderWorkflowService;

    public CallbackTimeoutScheduler(
            DurableCallbackRepository durableCallbackRepository,
            OrderWorkflowService orderWorkflowService
    ) {
        this.durableCallbackRepository = durableCallbackRepository;
        this.orderWorkflowService = orderWorkflowService;
    }

    @Scheduled(fixedDelayString = "${esspresso.workflow.timeout-check-interval-ms:1000}")
    public void sweepExpiredCallbacks() {
        List<DurableCallback> expired = durableCallbackRepository.findExpiredPendingCallbacks(Instant.now());
        for (DurableCallback callback : expired) {
            try {
                log.info("Timing out expired callback {} for order {} (phase={})",
                        callback.callbackId(), callback.orderId(), callback.phase());
                orderWorkflowService.handleCallbackTimeout(callback);
            } catch (Exception ex) {
                log.error("Error timing out callback {}: {}", callback.callbackId(), ex.getMessage(), ex);
            }
        }
    }
}
