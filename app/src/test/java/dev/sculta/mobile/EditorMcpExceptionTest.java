package dev.sculta.mobile;
import org.junit.Test;
import static org.junit.Assert.*;
public class EditorMcpExceptionTest {
 @Test public void preservesSafeCodeOnly() {
  assertEquals("AI_STALE",EditorMcpException.codeOf(new EditorMcpException("AI_STALE","test")));
  assertEquals("EDITOR_ERROR",EditorMcpException.codeOf(new EditorMcpException("bad code","test")));
  assertEquals("EDITOR_ERROR",EditorMcpException.codeOf(new RuntimeException("test")));
 }
}
