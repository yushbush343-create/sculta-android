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

    @Test public void restartResumesOnlyMatchingVerifiedRecords() throws Exception {
        java.io.File path = java.io.File.createTempFile("transfer", ".part");
        try {
            byte[] data = {2,3,4};
            String id = hash(data);
            ProjectTransfer first = new ProjectTransfer(100, path);
            assertEquals(0, first.begin(id, 3));
            assertTrue(first.append(id, 0, new byte[]{2,3}));
            try (java.io.FileOutputStream out = new java.io.FileOutputStream(path, true)) {
                out.write(7); // interrupted record
            }
            ProjectTransfer restarted = new ProjectTransfer(100, path);
            assertEquals(2, restarted.begin(id, 3));
            assertTrue(restarted.append(id, 2, new byte[]{4}));
            ProjectTransfer complete = new ProjectTransfer(100, path);
            assertEquals(3, complete.begin(id, 3));
            assertArrayEquals(data, complete.finish(id));
            assertEquals(0, new ProjectTransfer(100, path).begin(hash(new byte[]{1}), 1));
        } finally { path.delete(); }
    }

    @Test public void fullProviderRestoresEmptyDocumentAndRefusesExistingData() throws Exception {
        java.io.ByteArrayOutputStream stored = new java.io.ByteArrayOutputStream();
        ProjectDocument destination = new ProjectDocument() {
            public java.io.InputStream read() { return new java.io.ByteArrayInputStream(stored.toByteArray()); }
            public java.io.OutputStream truncate() {
                stored.reset();
                return new java.io.OutputStream() {
                    public void write(int b) throws java.io.IOException {
                        if (stored.size() >= 2) throw new java.io.IOException("full");
                        stored.write(b);
                    }
                };
            }
        };
        try { destination.save(new byte[]{1,2,3}); fail(); }
        catch (java.io.IOException expected) { assertEquals("full", expected.getMessage()); }
        assertEquals(0, stored.size());
        destination.save(new byte[]{5,6});
        try { destination.save(new byte[]{7}); fail(); }
        catch (java.io.IOException expected) { assertTrue(expected.getMessage().contains("empty")); }
        assertArrayEquals(new byte[]{5,6}, stored.toByteArray());
    }
}
