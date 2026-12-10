package dev.sculta.mobile;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class CloudflareTunnelUrlParser {
    private static final Pattern QUICK_TUNNEL_URL = Pattern.compile(
            "https://[a-z0-9-]+\\.trycloudflare\\.com(?![a-z0-9.-])",
            Pattern.CASE_INSENSITIVE
    );

    private CloudflareTunnelUrlParser() {
    }

    static String extract(String outputLine) {
        if (outputLine == null || outputLine.isEmpty()) return null;
        Matcher matcher = QUICK_TUNNEL_URL.matcher(outputLine);
        return matcher.find() ? matcher.group() : null;
    }
}
