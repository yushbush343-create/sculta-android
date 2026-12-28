package dev.sculta.mobile;

import java.util.Arrays;
import java.util.UUID;

/** A new picker selection invalidates all reads from the previous one. */
final class ProjectImport {
    private String token;
    private byte[] data;

    synchronized String stage(byte[] bytes) {
        data = bytes;
        token = UUID.randomUUID().toString();
        return token;
    }

    synchronized byte[] read(String key, int offset) {
        if (token == null || !token.equals(key) || offset < 0 || offset >= data.length) return null;
        return Arrays.copyOfRange(data, offset, Math.min(data.length, offset + 262144));
    }

    synchronized void release(String key) {
        if (token != null && token.equals(key)) {
            data = null;
            token = null;
        }
    }
}
