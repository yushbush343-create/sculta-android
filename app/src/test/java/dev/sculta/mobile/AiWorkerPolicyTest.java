package dev.sculta.mobile;
import org.junit.Test;
import static org.junit.Assert.*;
public class AiWorkerPolicyTest {
 @Test public void endpointRequiresExplicitHttpLoopbackOrHttps() {
   assertEquals("https://worker.example:8443", AiWorkerPolicy.endpoint("https://worker.example:8443/"));
   assertEquals("http://127.0.0.1:8123", AiWorkerPolicy.endpoint("http://127.0.0.1:8123"));
   for(String bad:new String[]{"http://example.org","https://user:pass@worker.example","https://worker.example/#x","https://worker.example/a","https://worker.example?token=x","https://appassets.androidplatform.net","http://127.0.0.2:8","file:///tmp/x"}) {
     try { AiWorkerPolicy.endpoint(bad); fail(bad); } catch(IllegalArgumentException expected) {}
   }
 }
 @Test public void allowsOnlyWorkerApiRoutesAndMethods() {
   assertTrue(AiWorkerPolicy.allowed("GET","/v1/health"));
   assertTrue(AiWorkerPolicy.allowed("GET","/v1/jobs?project=my-project"));
   assertTrue(AiWorkerPolicy.allowed("POST","/v1/jobs/job1/cancel"));
   assertTrue(AiWorkerPolicy.allowed("GET","/v1/jobs/job1/files/mesh.glb"));
   assertTrue(AiWorkerPolicy.allowed("GET","/v1/jobs/job1/files/mesh.glb?project=my-project"));
   assertTrue(AiWorkerPolicy.allowed("POST","/v1/jobs/job1/cancel?project=my-project"));
   assertTrue(AiWorkerPolicy.allowed("PUT","/v1/files/"+"a".repeat(64)));
   assertTrue(AiWorkerPolicy.allowed("HEAD","/v1/files/"+"a".repeat(64)+"?project=my-project"));
   for(String p:new String[]{"//example.com","/v1/jobs/../health","/v1/jobs/job1/files/..","/v1/jobs/job1/files/%2e%2e","/v1/jobs?project=x&extra=y","/v1/jobs/job1/files/a/b","/v1/health#test"}) assertFalse(p,AiWorkerPolicy.allowed("GET",p));
   assertFalse(AiWorkerPolicy.allowed("DELETE","/v1/jobs/job1"));
 }
}
