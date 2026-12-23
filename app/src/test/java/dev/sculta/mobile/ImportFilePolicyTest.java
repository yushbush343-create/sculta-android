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
    public void establishedProjectAndMeshFormatsKeepTheNormalLimit() {
        for (String name : new String[]{"project.scultaproject", "asset.glb", "asset.obj", "asset.stl", "script.sculta", "readme.txt"}) {
            assertTrue(ImportFilePolicy.supports(name));
            assertEquals(1000000, ImportFilePolicy.byteLimit(name, 1000000));
        }
    }
    @Test
    public void portableAssetPackageUsesBoundedNormalImport() {
        assertTrue(ImportFilePolicy.supports("Assembly.SCULTAASSET"));
        assertEquals(25 * 1024 * 1024, ImportFilePolicy.byteLimit("Assembly.SCULTAASSET", 25 * 1024 * 1024));
        assertFalse(ImportFilePolicy.supports("Assembly.scultaasset.exe"));
    }
}
