package dev.sculta.mobile;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** One bounded transfer per WebView bridge. Only verified bytes reach the file picker. */
final class ProjectTransfer {
    private final int limit;
    private String id;
    private byte[] data;
    private int offset;

    private final File journal;
    private long end;

    ProjectTransfer(int limit) { this(limit, null); }
    ProjectTransfer(int limit, File journal) {
        this.limit = limit;
        this.journal = journal;
    }

    // Keep one private prefix. Ignore an interrupted or damaged trailing record.
    private void resume() throws IOException {
        try (RandomAccessFile file = new RandomAccessFile(journal, "rw")) {
            if (file.length() < 70 || !id.equals(file.readUTF()) || file.readInt() != data.length) {
                file.setLength(0);
                file.writeUTF(id);
                file.writeInt(data.length);
            }
            end = file.getFilePointer();
            while (file.length() - end >= 70 && offset < data.length) {
                int n = file.readInt();
                if (n <= 0 || n > 262144 || n > data.length - offset || file.length() - end < 70L + n) break;
                String expected = file.readUTF();
                byte[] part = new byte[n];
                file.readFully(part);
                if (!digest(part).equals(expected)) break;
                System.arraycopy(part, 0, data, offset, n);
                offset += n;
                end = file.getFilePointer();
            }
            file.setLength(end);
        }
    }

    synchronized int begin(String hash, int length) {
        if (length <= 0 || length > limit || hash == null || !hash.matches("[a-f0-9]{64}")) return -1;
        if (!hash.equals(id) || data.length != length) {
            data = new byte[length];
            id = hash;
            offset = 0;
            if (journal != null) {
                try { resume(); }
                catch (IOException failure) {
                    journal.delete();
                    id = null;
                    data = null;
                    return -1;
                }
            }
        }
        return offset;
    }

    synchronized boolean append(String hash, int start, byte[] chunk) {
        if (id == null || !id.equals(hash) || start != offset || chunk.length == 0
                || chunk.length > 262144 || chunk.length > data.length - offset) return false;
        if (journal != null) {
            try (RandomAccessFile file = new RandomAccessFile(journal, "rw")) {
                file.seek(end);
                file.writeInt(chunk.length);
                file.writeUTF(digest(chunk));
                file.write(chunk);
                file.getFD().sync();
                end = file.getFilePointer();
            } catch (IOException failure) { return false; }
        }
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
        if (journal != null) journal.delete();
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
