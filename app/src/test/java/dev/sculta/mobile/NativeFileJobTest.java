package dev.sculta.mobile;

import org.junit.Test;
import static org.junit.Assert.*;
import java.util.ArrayDeque;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicInteger;

public class NativeFileJobTest {
    private static final class Queue implements Executor {
        final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
        public void execute(Runnable command) { tasks.add(command); }
        void run() { tasks.remove().run(); }
    }
    @Test public void readAndEncodeAreDeferredAndOnlyOneImportCanBeInFlight() {
        Queue worker = new Queue(), ui = new Queue();
        NativeFileJob job = new NativeFileJob(worker, ui);
        AtomicInteger reads = new AtomicInteger(), callbacks = new AtomicInteger();
        assertTrue(job.submit(() -> { reads.incrementAndGet(); return "encoded"; }, value -> {
            assertEquals("encoded", value); callbacks.incrementAndGet();
        }, error -> fail(error.getMessage())));
        assertEquals(0, reads.get());
        assertFalse(job.submit(() -> "second", value -> fail(), error -> fail()));
        worker.run(); assertEquals(1, reads.get()); assertEquals(0, callbacks.get());
        assertFalse(job.submit(() -> "second", value -> fail(), error -> fail()));
        ui.run(); assertEquals(1, callbacks.get());
        assertTrue(job.submit(() -> "next", value -> {}, error -> fail()));
    }
    @Test public void errorsDeliveredOnceAndDestroyedActivityNeverReceivesCallbacks() {
        Queue worker = new Queue(), ui = new Queue();
        NativeFileJob job = new NativeFileJob(worker, ui);
        AtomicInteger errors = new AtomicInteger();
        assertTrue(job.submit(() -> { throw new java.io.IOException("bad file"); }, value -> fail(), error -> {
            assertEquals("bad file", error.getMessage()); errors.incrementAndGet();
        }));
        worker.run(); ui.run(); assertEquals(1, errors.get());
        assertTrue(job.submit(() -> "data", value -> fail(), error -> fail()));
        worker.run(); job.close(); ui.run();
        assertFalse(job.submit(() -> "late", value -> fail(), error -> fail()));
    }
    @Test public void closedBeforeReadSkipsProviderWork() {
        Queue worker = new Queue(), ui = new Queue();
        NativeFileJob job = new NativeFileJob(worker, ui);
        assertTrue(job.submit(() -> { fail(); return ""; }, value -> fail(), error -> fail()));
        job.close(); worker.run(); assertTrue(ui.tasks.isEmpty());
    }
}
