package dev.sculta.mobile;

import java.nio.ByteBuffer;

/** A single opaque preview, largest mip first. No texture or activity references. */
final class SurfaceMip {
    interface Encoder {
        void encode(ByteBuffer rgb, int width, ByteBuffer output);
    }

    static int inputBytes(int width) {
        if (width != 128 && width != 256) throw new IllegalArgumentException("Invalid preview size");
        return 4 * width * width - 1;
    }

    static byte[] encode(int width, byte[] rgb, Encoder encoder) {
        if (inputBytes(width) != rgb.length) throw new IllegalArgumentException("Invalid mip chain");
        int length = 0;
        for (int n = width; n > 0; n >>= 1) length += bytes(n);
        byte[] result = new byte[length];
        ByteBuffer src = ByteBuffer.allocateDirect(width * width * 3);
        ByteBuffer dst = ByteBuffer.allocateDirect(bytes(width));
        int in = 0, out = 0;
        for (int n = width; n > 0; n >>= 1) {
            int size = bytes(n);
            src.clear();
            src.put(rgb, in, n * n * 3);
            src.flip();
            dst.clear();
            dst.limit(size);
            encoder.encode(src, n, dst);
            dst.position(0);
            dst.get(result, out, size);
            in += n * n * 3;
            out += size;
        }
        return result;
    }

    private static int bytes(int n) {
        int blocks = (n + 3) / 4;
        return blocks * blocks * 8;
    }

    private SurfaceMip() {}
}
