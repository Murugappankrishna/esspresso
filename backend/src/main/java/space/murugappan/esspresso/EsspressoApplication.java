package space.murugappan.esspresso;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.scheduling.annotation.EnableScheduling;
import space.murugappan.esspresso.config.EsspressoProperties;

@SpringBootApplication
@EnableScheduling
@EnableConfigurationProperties(EsspressoProperties.class)
public class EsspressoApplication {

	public static void main(String[] args) {
		SpringApplication.run(EsspressoApplication.class, args);
	}

}
