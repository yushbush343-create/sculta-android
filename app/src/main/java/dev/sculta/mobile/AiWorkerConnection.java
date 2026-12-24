package dev.sculta.mobile;

/** Each configuration, even the same origin, invalidates queued requests. */
final class AiWorkerConnection {
    static final class Lease {
        final String origin;
        Lease(String origin) { this.origin = origin; }
    }
    private volatile Lease active;
    synchronized void configure(String origin) { active = new Lease(AiWorkerPolicy.endpoint(origin)); }
    synchronized void disconnect() { active = null; }
    Lease lease() { return active; }
    boolean current(Lease lease) { return lease != null && active == lease; }
}
