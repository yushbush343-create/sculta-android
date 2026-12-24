package dev.sculta.mobile;

import java.net.URI;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** External browser handoff only; not an application HTTP client. */
final class AddonExternalLinkPolicy {
    private static final Pattern URL = Pattern.compile("^https://([a-z0-9.-]+)(/[A-Za-z0-9._~-]+)*/?$");
    private static final Pattern LABEL = Pattern.compile("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$");
    private static final Pattern TLD = Pattern.compile("^[a-z]{2,24}$");
    private static final Set<String> BLOCKED = Set.of("local", "localhost", "test", "invalid", "home", "lan", "internal", "onion");

    private AddonExternalLinkPolicy() {}

    static String validate(String input) {
        if (input == null || input.length() > 512 || input.indexOf("//", 8) >= 0)
            throw new IllegalArgumentException("Use a static HTTPS documentation link.");
        Matcher matcher = URL.matcher(input);
        if (!matcher.matches()) throw new IllegalArgumentException("Invalid HTTPS documentation link.");
        String host = matcher.group(1);
        String[] labels = host.split("\\.", -1);
        String last = labels[labels.length - 1];
        if (host.length() > 253 || labels.length < 2 || !TLD.matcher(last).matches() || BLOCKED.contains(last)
                || host.equals("appassets.androidplatform.net") || host.endsWith(".appassets.androidplatform.net"))
            throw new IllegalArgumentException("Invalid public HTTPS hostname.");
        for (String label : labels) {
            if (!LABEL.matcher(label).matches() || label.startsWith("xn--"))
                throw new IllegalArgumentException("Invalid public HTTPS hostname.");
        }
        for (String segment : input.substring(8 + host.length()).split("/"))
            if (segment.equals(".") || segment.equals(".."))
                throw new IllegalArgumentException("Invalid HTTPS path.");
        URI parsed = URI.create(input);
        if (!host.equals(parsed.getHost()) || parsed.getRawUserInfo() != null || parsed.getPort() != -1
                || parsed.getRawQuery() != null || parsed.getRawFragment() != null)
            throw new IllegalArgumentException("Invalid HTTPS link.");
        return input;
    }
}
