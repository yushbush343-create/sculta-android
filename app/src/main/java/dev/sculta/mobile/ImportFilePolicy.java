package dev.sculta.mobile;

import java.util.Locale;

final class ImportFilePolicy {
    private ImportFilePolicy() {}

    static boolean supports(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        return lower.endsWith(".glb") || lower.endsWith(".obj") || lower.endsWith(".stl")
                || lower.endsWith(".sculta") || lower.endsWith(".scultaproject")
                || lower.endsWith(".scultabrush") || lower.endsWith(".scultaaddon") || lower.endsWith(".scultabundle") || lower.endsWith(".scultacache") || lower.endsWith(".txt");
    }

    static int byteLimit(String name, int normalLimit) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".scultabrush")) return 8192;
        if (lower.endsWith(".scultaaddon")) return Math.min(262144, normalLimit);
        return normalLimit;
    }
}
