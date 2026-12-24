package dev.sculta.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import org.junit.Test;

public class ImportFilePolicyTest {
    @Test
    public void portableBrushFilesAreRecognizedWithIndependentReadLimit() {
        assertTrue(ImportFilePolicy.supports("Detail Taper.SCULTABRUSH"));
        assertEquals(8192, ImportFilePolicy.byteLimit("Detail Taper.SCULTABRUSH", 1000000));
        assertFalse(ImportFilePolicy.supports("Detail Taper.scultabrush.json"));
    }

    @Test
    public void addonPackagesAreRecognizedWithIndependentReadLimit() {
        assertTrue(ImportFilePolicy.supports("Macro.SCULTAADDON"));
        assertEquals(262144, ImportFilePolicy.byteLimit("Macro.SCULTAADDON", 1000000));
        assertFalse(ImportFilePolicy.supports("Macro.scultaaddon.js"));
        assertFalse(ImportFilePolicy.supports("Macro.zip"));
    }

    @Test
    public void projectBundlesAreBounded() {
        assertTrue(ImportFilePolicy.supports("project.scultabundle"));
        assertEquals(1000000, ImportFilePolicy.byteLimit("project.scultabundle", 1000000));
        assertFalse(ImportFilePolicy.supports("project.scultabundle.zip"));
    }

    @Test
    public void streamedCacheFilesUseBoundedNormalImport() {
        assertTrue(ImportFilePolicy.supports("Changing.SCULTACACHE"));
        assertEquals(1000000, ImportFilePolicy.byteLimit("Changing.SCULTACACHE", 1000000));
        assertFalse(ImportFilePolicy.supports("Changing.scultacache.zip"));
        assertFalse(ImportFilePolicy.supports("Source.abc"));
    }

    @Test
    public void establishedProjectAndMeshFormatsKeepTheNormalLimit() {
        for (String name : new String[]{"project.scultaproject", "asset.glb", "asset.obj", "asset.stl", "script.sculta", "readme.txt"}) {
            assertTrue(ImportFilePolicy.supports(name));
            assertEquals(1000000, ImportFilePolicy.byteLimit(name, 1000000));
        }
    }
}
