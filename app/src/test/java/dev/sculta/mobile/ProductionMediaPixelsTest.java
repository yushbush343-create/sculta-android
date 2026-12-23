package dev.sculta.mobile;
import org.junit.Test;
import static org.junit.Assert.*;
public class ProductionMediaPixelsTest {
 @Test public void timestampRationalContiguous(){
  assertEquals(0,ProductionMediaPixels.frameMicros(0,30000,1001));
  assertEquals(1001000,ProductionMediaPixels.frameMicros(30,30000,1001));
  assertEquals(33367,ProductionMediaPixels.frameMicros(1,30000,1001));
 }
 @Test public void planarBlackWhiteAndChroma(){
  byte[] rgba=new byte[]{0,0,0,(byte)255,(byte)255,(byte)255,(byte)255,(byte)255,(byte)255,0,0,(byte)255,0,0,(byte)255,(byte)255};
  byte[] planar=ProductionMediaPixels.rgbaToYuv420(rgba,2,2,false);
  assertEquals(6,planar.length);assertEquals(16,planar[0]&255);assertEquals(235,planar[1]&255);assertEquals(81,planar[2]&255);assertEquals(41,planar[3]&255);
  byte[] nv=ProductionMediaPixels.rgbaToYuv420(rgba,2,2,true);assertArrayEquals(planar,nv);
 }
 @Test public void rejectsInvalidLengthAndDimensions(){
  assertThrows(IllegalArgumentException.class,()->ProductionMediaPixels.rgbaToYuv420(new byte[15],2,2,false));
  assertThrows(IllegalArgumentException.class,()->ProductionMediaPixels.rgbaToYuv420(new byte[12],3,1,false));
 }
}
