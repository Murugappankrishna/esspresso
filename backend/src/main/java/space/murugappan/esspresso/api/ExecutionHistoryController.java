package space.murugappan.esspresso.api;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Schedulers;
import space.murugappan.esspresso.api.dto.ExecutionHistoryResponse;
import space.murugappan.esspresso.workflow.ExecutionHistoryService;

@RestController
public class ExecutionHistoryController {

    private final ExecutionHistoryService executionHistoryService;

    public ExecutionHistoryController(ExecutionHistoryService executionHistoryService) {
        this.executionHistoryService = executionHistoryService;
    }

    @GetMapping("/execution/history")
    public Mono<ExecutionHistoryResponse> getExecutionHistory(
            @RequestParam(required = false) String orderId,
            @RequestParam(required = false) String executionArn
    ) {
        return Mono.fromCallable(() -> executionHistoryService.getExecutionHistory(orderId, executionArn))
                .subscribeOn(Schedulers.boundedElastic());
    }

    @GetMapping("/execution/history/{executionArn}")
    public Mono<ExecutionHistoryResponse> getExecutionHistoryByArn(
            @PathVariable String executionArn,
            @RequestParam(required = false) String orderId
    ) {
        return Mono.fromCallable(() -> executionHistoryService.getExecutionHistory(orderId, executionArn))
                .subscribeOn(Schedulers.boundedElastic());
    }
}
