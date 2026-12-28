package dev.sculta.mobile;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Only create fresh documents. A provider may reject cleanup after a failed write. */
interface ProjectDocument {
    InputStream read() throws IOException;
    OutputStream truncate() throws IOException;

    default void save(byte[] bytes) throws IOException {
        try (InputStream input = read()) {
            if (input == null || input.read() != -1)
                throw new IOException("Choose an empty document or a new project name.");
        }
        try (OutputStream output = truncate()) {
            if (output == null) throw new IOException("Destination unavailable.");
            output.write(bytes);
            output.flush();
        } catch (IOException | RuntimeException failure) {
            try (OutputStream cleanup = truncate()) {
                if (cleanup == null) throw new IOException("Cannot clear incomplete file.");
            } catch (IOException | RuntimeException blocked) {
                failure.addSuppressed(blocked);
                throw new IOException("Save failed. A partial file may remain at the destination.", failure);
            }
            throw failure;
        }
    }
}
