package space.murugappan.esspresso.model;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;

@JsonInclude(JsonInclude.Include.NON_NULL)
public record OrderDetails(
        String drinkType,
        String size,
        List<String> customizations
) {
}
