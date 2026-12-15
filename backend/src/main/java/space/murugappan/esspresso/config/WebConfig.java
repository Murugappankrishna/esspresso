package space.murugappan.esspresso.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.reactive.CorsWebFilter;
import org.springframework.web.cors.reactive.UrlBasedCorsConfigurationSource;
import org.springframework.web.reactive.HandlerMapping;
import org.springframework.web.reactive.handler.SimpleUrlHandlerMapping;
import org.springframework.web.reactive.socket.WebSocketHandler;
import org.springframework.web.reactive.socket.server.support.WebSocketHandlerAdapter;
import org.springframework.web.server.WebFilter;
import space.murugappan.esspresso.realtime.RealtimeEventsWebSocketHandler;

import java.util.List;
import java.util.Map;

@Configuration
public class WebConfig {

    @Bean
    public CorsWebFilter corsWebFilter(EsspressoProperties properties) {
        CorsConfiguration config = new CorsConfiguration();
        List<String> origins = properties.cors().allowedOrigins();
        if (origins == null || origins.isEmpty() || origins.contains("*")) {
            config.addAllowedOriginPattern("*");
        } else {
            origins.forEach(config::addAllowedOrigin);
        }
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "OPTIONS"));
        config.addAllowedHeader("*");

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);
        return new CorsWebFilter(source);
    }

    @Bean
    public HandlerMapping webSocketHandlerMapping(RealtimeEventsWebSocketHandler wsHandler) {
        Map<String, WebSocketHandler> urlMap = Map.of(
                "/ws/events", wsHandler,
                "/event/realtime", wsHandler
        );
        SimpleUrlHandlerMapping mapping = new SimpleUrlHandlerMapping();
        mapping.setOrder(-1);
        mapping.setUrlMap(urlMap);
        return mapping;
    }

    @Bean
    public WebSocketHandlerAdapter webSocketHandlerAdapter() {
        return new WebSocketHandlerAdapter();
    }

    @Bean
    public WebFilter staleCacheHeaderWebFilter(EsspressoProperties properties) {
        return (exchange, chain) -> {
            if (properties.bugs().enabled() && properties.bugs().staleCacheHeaders()) {
                ServerHttpRequest request = exchange.getRequest();
                String path = request.getPath().pathWithinApplication().value();
                if (HttpMethod.GET.equals(request.getMethod())
                        && (path.startsWith("/orders") || path.startsWith("/config/"))) {
                    exchange.getResponse().getHeaders().setCacheControl("public, max-age=30");
                }
            }
            return chain.filter(exchange);
        };
    }
}
