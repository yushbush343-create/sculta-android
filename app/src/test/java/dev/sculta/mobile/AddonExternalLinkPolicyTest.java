package dev.sculta.mobile;

import org.junit.Test;
import static org.junit.Assert.*;

public class AddonExternalLinkPolicyTest {
    @Test public void publicAsciiHttpsDocumentationPathOnly() {
        String url = "https://docs.example.org/manual/index.html";
        assertEquals(url, AddonExternalLinkPolicy.validate(url));
        for (String bad : new String[]{
            "http://docs.example.org/a", "https://user@docs.example.org/a",
            "https://docs.example.org/a?secret=x", "https://docs.example.org/a#scene",
            "https://docs.example.org/%2e%2e/a", "https://docs.example.org/../a",
            "https://localhost/a", "https://127.0.0.1/a", "https://[::1]/a",
            "https://private.local/a", "https://appassets.androidplatform.net/assets/index.html",
            "https://docs.example.org:443/a", "https://docs.example.org//a",
            "https://docs.example.org\\evil", "https://docs.example.org/a b",
            "https://xn--e1afmkfd.xn--p1ai/a", "https://docs.example.org/a\n"
        }) {
            try { AddonExternalLinkPolicy.validate(bad); fail("Accepted " + bad); }
            catch (IllegalArgumentException expected) { /* expected */ }
        }
    }
}
