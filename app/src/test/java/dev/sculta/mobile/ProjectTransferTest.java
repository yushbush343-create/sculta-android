package dev.sculta.mobile;

import java.security.MessageDigest;
import java.util.Arrays;
import org.junit.Test;
import static org.junit.Assert.*;

public class ProjectTransferTest {
    private static String hash(byte[] data) throws Exception {
        StringBuilder result = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(data))
            result.append(String.format("%02x", b & 255));
        return result.toString();
    }

    @Test public void resumeAndVerifyAtLimit() throws Exception {
        int limit = 25 * 1024 * 1024;
        ProjectTransfer t = new ProjectTransfer(limit);
        byte[] data = new byte[limit];
        data[limit-1] = 9;
        String id = hash(data);
        assertEquals(-1, t.begin(id, limit + 1));
        assertEquals(0, t.begin(id, limit));
        byte[] first = new byte[262144];
        assertFalse(t.append(id, 1, first));
        assertTrue(t.append(id, 0, first));
        assertNull(t.finish(id));
        assertEquals(first.length, t.begin(id, limit));
        for (int i = first.length; i < limit; i += first.length)
            assertTrue(t.append(id, i, Arrays.copyOfRange(data, i, i + first.length)));
        assertArrayEquals(data, t.finish(id));
        assertNull(t.finish(id));
    }

    @Test public void rejectsStaleAndDamagedTransfers() throws Exception {
        ProjectTransfer t = new ProjectTransfer(100);
        String old = hash(new byte[]{1}), id = hash(new byte[]{2});
        assertEquals(0, t.begin(old, 1));
        assertEquals(0, t.begin(id, 1));
        assertFalse(t.append(old, 0, new byte[]{1}));
        assertTrue(t.append(id, 0, new byte[]{1}));
        assertNull(t.finish(id));
        assertEquals(0, t.begin(id, 1));
    }

    @Test public void importReaderAcceptsExactLimitAndRejectsExtraByte() throws Exception {
        int limit = ImportFilePolicy.byteLimit("test.scultaproject", 25 * 1024 * 1024);
        assertEquals(26214400, limit);
        byte[] source = new byte[limit + 1];
        source[limit - 1] = 42;
        byte[] bytes = ImportFilePolicy.readLimited(
                new java.io.ByteArrayInputStream(source, 0, limit), limit, "limit");
        assertEquals(limit, bytes.length);
        assertEquals(42, bytes[limit - 1]);
        try {
            ImportFilePolicy.readLimited(new java.io.ByteArrayInputStream(source), limit, "limit");
            fail("accepted oversized input");
        } catch (java.io.IOException expected) {
            assertEquals("limit", expected.getMessage());
        }
    }

    @Test public void importChunksAreBoundToOneSelection() throws Exception {
        ProjectImport source = new ProjectImport();
        byte[] data = new byte[262145];
        data[262144] = 7;
        String first = source.stage(data);
        assertEquals(262144, source.read(first, 0).length);
        assertArrayEquals(new byte[]{7}, source.read(first, 262144));
        assertNull(source.read(first, -1));
        assertNull(source.read(first, data.length));
        String next = source.stage(data);
        source.release(first);
        assertNull(source.read(first, 0));
        assertEquals(262144, source.read(next, 0).length);
        source.release(next);
        assertNull(source.read(next, 0));
    }
}
