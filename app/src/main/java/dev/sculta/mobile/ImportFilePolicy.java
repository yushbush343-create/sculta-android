package dev.sculta.mobile;

import java.util.Locale;

final class ImportFilePolicy {
    private ImportFilePolicy() {}

    static boolean supports(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        return lower.endsWith(".bvh") || lower.endsWith(".c3d") || lower.endsWith(".fbx") || lower.endsWith(".glb") || lower.endsWith(".obj") || lower.endsWith(".stl")
                || lower.endsWith(".sculta") || lower.endsWith(".scultaproject")
                || lower.endsWith(".scultabrush") || lower.endsWith(".txt");
    }

    static int byteLimit(String name, int normalLimit) {
        return name.toLowerCase(Locale.ROOT).endsWith(".scultabrush") ? 8192 : normalLimit;
    }
}
