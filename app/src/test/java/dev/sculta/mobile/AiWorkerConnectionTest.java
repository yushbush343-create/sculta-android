package dev.sculta.mobile;
import org.junit.Test;
import static org.junit.Assert.*;
public class AiWorkerConnectionTest {
 @Test public void sameOriginReconfigurationRevokesQueuedRequest() {
  AiWorkerConnection c=new AiWorkerConnection();
  assertNull(c.lease()); c.configure("https://worker.example"); AiWorkerConnection.Lease first=c.lease();
  assertTrue(c.current(first)); c.configure("https://worker.example");
  assertFalse(c.current(first)); assertTrue(c.current(c.lease()));
  AiWorkerConnection.Lease second=c.lease(); c.disconnect();
  assertFalse(c.current(second)); assertNull(c.lease());
 }
 @Test public void invalidConfigurationPreservesPriorConnection() {
  AiWorkerConnection c=new AiWorkerConnection(); c.configure("https://worker.example"); var lease=c.lease();
  try{c.configure("http://example.org"); fail();}catch(IllegalArgumentException expected){}
  assertTrue(c.current(lease));
 }
}
