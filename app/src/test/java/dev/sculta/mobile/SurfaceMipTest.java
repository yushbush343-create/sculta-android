package dev.sculta.mobile;

import static org.junit.Assert.*;
import org.junit.Test;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;

public class SurfaceMipTest {
    @Test public void limitsAndLevels() {
        assertEquals(65535, SurfaceMip.inputBytes(128));
        assertEquals(262143, SurfaceMip.inputBytes(256));
        assertThrows(IllegalArgumentException.class, () -> SurfaceMip.inputBytes(512));
        assertThrows(IllegalArgumentException.class, () -> SurfaceMip.encode(256, new byte[1], null));
    }
    @Test public void boundedDirectBuffersAndChainOrder() {
        byte[] pixels = new byte[SurfaceMip.inputBytes(256)];
        List<Integer> sizes = new ArrayList<>();
        byte[] result = SurfaceMip.encode(256, pixels, (src,n,dst) -> {
            assertTrue(src.isDirect() && dst.isDirect());
            assertEquals(n*n*3,src.remaining());
            sizes.add(n);
            while (dst.hasRemaining()) dst.put((byte) n);
        });
        assertEquals(43704,result.length);
        assertEquals(java.util.Arrays.asList(256,128,64,32,16,8,4,2,1),sizes);
        assertEquals(128, result[32768] & 255);
        assertEquals(1, result[result.length-1]);
    }
}
