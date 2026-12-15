package space.murugappan.esspresso.model;

import com.fasterxml.jackson.annotation.JsonInclude;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record CallbackIds(
        String acceptance,
        String completion
) {
}
