package dev.sculta.mobile;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** One bounded transfer per WebView bridge. Only verified bytes reach the file picker. */
final class ProjectTransfer {
    private final int limit;
    private String id;
    private byte[] data;
    private int offset;

    ProjectTransfer(int limit) { this.limit = limit; }

    synchronized int begin(String hash, int length) {
        if (length <= 0 || length > limit || hash == null || !hash.matches("[a-f0-9]{64}")) return -1;
        if (!hash.equals(id) || data.length != length) {
            data = new byte[length];
            id = hash;
            offset = 0;
        }
        return offset;
    }

    synchronized boolean append(String hash, int start, byte[] chunk) {
        if (id == null || !id.equals(hash) || start != offset || chunk.length == 0
                || chunk.length > 262144 || chunk.length > data.length - offset) return false;
        System.arraycopy(chunk, 0, data, offset, chunk.length);
        offset += chunk.length;
        return true;
    }

    synchronized byte[] finish(String hash) {
        if (id == null || !id.equals(hash) || offset != data.length) return null;
        byte[] result = data;
        data = null;
        id = null;
        offset = 0;
        return hash.equals(digest(result)) ? result : null;
    }

    static String digest(byte[] result) {
        try {
            StringBuilder actual = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(result))
                actual.append(String.format("%02x", b & 255));
            return actual.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }
}
