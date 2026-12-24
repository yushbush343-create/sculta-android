package dev.sculta.mobile;
/** Error code survives WebView, local HTTP and remote relay boundaries. */
final class EditorMcpException extends IllegalStateException {
    final String code;
    EditorMcpException(String code, String message) {
        super(message);
        this.code=code!=null&&code.matches("[A-Z0-9_]{1,48}")?code:"EDITOR_ERROR";
    }
    static String codeOf(Exception error) {
        return error instanceof EditorMcpException?((EditorMcpException)error).code:"EDITOR_ERROR";
    }
}
