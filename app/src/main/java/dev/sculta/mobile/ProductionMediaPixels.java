package dev.sculta.mobile;

/** Deterministic integer video clock and BT.601 limited-range YUV420 conversion. */
final class ProductionMediaPixels {
    private ProductionMediaPixels() {}

    static long frameMicros(int index, int numerator, int denominator) {
        if (index < 0 || numerator <= 0 || denominator <= 0 || (double) numerator / denominator < 1 || (double) numerator / denominator > 120)
            throw new IllegalArgumentException("Invalid rational frame clock");
        return Math.round((double) index * denominator * 1000000d / numerator);
    }

    static byte[] rgbaToYuv420(byte[] rgba, int width, int height, boolean semiplanar) {
        if (width < 2 || height < 2 || (width & 1) != 0 || (height & 1) != 0 ||
                width > 3840 || height > 2160 || rgba == null || rgba.length != (long) width * height * 4)
            throw new IllegalArgumentException("Invalid RGBA frame");
        int pixels = width * height;
        byte[] out = new byte[pixels + pixels / 2];
        for (int y = 0; y < height; y += 2) {
            for (int x = 0; x < width; x += 2) {
                int rs = 0, gs = 0, bs = 0;
                for (int dy = 0; dy < 2; ++dy) for (int dx = 0; dx < 2; ++dx) {
                    int p = (y + dy) * width + x + dx, i = 4 * p;
                    int r = rgba[i] & 255, g = rgba[i + 1] & 255, b = rgba[i + 2] & 255;
                    out[p] = (byte) clamp(((2568 * r + 5041 * g + 979 * b + 5000) / 10000) + 16);
                    rs += r; gs += g; bs += b;
                }
                int r = (rs + 2) / 4, g = (gs + 2) / 4, b = (bs + 2) / 4;
                byte u = (byte) clamp(((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128);
                byte v = (byte) clamp(((112 * r - 94 * g - 18 * b + 128) >> 8) + 128);
                int i = (y / 2) * (width / 2) + x / 2;
                if (semiplanar) { out[pixels + i * 2] = u; out[pixels + i * 2 + 1] = v; }
                else { out[pixels + i] = u; out[pixels + pixels / 4 + i] = v; }
            }
        }
        return out;
    }

    private static int clamp(int n) { return Math.max(0, Math.min(255, n)); }
}
