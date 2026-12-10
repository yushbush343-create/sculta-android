package dev.sculta.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public final class CloudflareTunnelUrlParserTest {
    @Test
    public void extractsQuickTunnelUrlFromCloudflaredLogLine() {
        assertEquals(
                "https://quiet-blue-otter.trycloudflare.com",
                CloudflareTunnelUrlParser.extract(
                        "INF | Your quick Tunnel has been created: https://quiet-blue-otter.trycloudflare.com"
                )
        );
    }

    @Test
    public void extractsUrlFromJsonLikeOutput() {
        assertEquals(
                "https://device-123.trycloudflare.com",
                CloudflareTunnelUrlParser.extract("{\"url\":\"https://device-123.trycloudflare.com\"}")
        );
    }

    @Test
    public void rejectsNonCloudflareHosts() {
        assertNull(CloudflareTunnelUrlParser.extract("https://example.com"));
        assertNull(CloudflareTunnelUrlParser.extract(
                "https://device.trycloudflare.com.attacker.test"
        ));
    }

    @Test
    public void handlesEmptyOutput() {
        assertNull(CloudflareTunnelUrlParser.extract(null));
        assertNull(CloudflareTunnelUrlParser.extract(""));
    }
}
