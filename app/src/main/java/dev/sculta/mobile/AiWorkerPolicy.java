package dev.sculta.mobile;

import java.net.URI;
import java.util.regex.Pattern;

/** Only the configured worker origin and documented API are accessible via the bridge. */
final class AiWorkerPolicy {
    private static final String ID = "[A-Za-z0-9][A-Za-z0-9._-]{0,63}";
    private static final String HASH = "[0-9a-f]{64}";
    private static final Pattern JOB = Pattern.compile("/v1/jobs/" + ID);
    private static final Pattern CONTROL = Pattern.compile("/v1/jobs/" + ID + "/(?:cancel|resume)");
    private static final Pattern ASSET = Pattern.compile("/v1/jobs/" + ID + "/files/" + ID);
    private static final Pattern UPLOAD = Pattern.compile("/v1/files/" + HASH);
    private static final Pattern LIST = Pattern.compile("/v1/jobs(?:\\?project=" + ID + ")?");
    private AiWorkerPolicy() {}

    static String endpoint(String value) {
        if(value == null || value.length() > 512) throw new IllegalArgumentException("Invalid AI worker origin.");
        URI u;
        try { u = URI.create(value); } catch(RuntimeException e) { throw new IllegalArgumentException("Invalid AI worker origin."); }
        String host = u.getHost(), scheme = u.getScheme(), path = u.getRawPath();
        if(host == null || !("https".equals(scheme) || ("http".equals(scheme) && "127.0.0.1".equals(host)))
            || u.getRawUserInfo()!=null || u.getRawQuery()!=null || u.getRawFragment()!=null
            || !("".equals(path)||"/".equals(path)) || u.getPort()==0 || u.getPort()>65535
            || host.equalsIgnoreCase("appassets.androidplatform.net") || !host.matches("[A-Za-z0-9.-]+"))
            throw new IllegalArgumentException("Use a worker HTTPS origin, or HTTP 127.0.0.1 for local development.");
        return scheme + "://" + host + (u.getPort()==-1 ? "" : ":"+u.getPort());
    }

    static boolean allowed(String method, String path) {
        if(path==null || path.length()>512 || path.contains("..") || method==null) return false;
        String route=path;
        int q=path.indexOf('?');
        if(q>=0){
            if(!path.substring(q+1).matches("project="+ID))return false;
            route=path.substring(0,q);
            if(!route.startsWith("/v1/jobs")&&!UPLOAD.matcher(route).matches())return false;
        }
        switch(method) {
            case "GET": return path.equals("/v1/health")||LIST.matcher(path).matches()||JOB.matcher(route).matches()||ASSET.matcher(route).matches();
            case "POST": return path.equals("/v1/jobs")||CONTROL.matcher(route).matches();
            case "HEAD": case "PUT": return UPLOAD.matcher(route).matches();
            default: return false;
        }
    }
}
