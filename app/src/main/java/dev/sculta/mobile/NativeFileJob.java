package dev.sculta.mobile;

import java.util.concurrent.Callable;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.Consumer;

/** One bounded native provider read at a time, with delivery on the activity thread. */
final class NativeFileJob {
    private final Executor worker, ui;
    private boolean busy, closed;

    NativeFileJob(Executor worker, Executor ui) {
        this.worker = worker;
        this.ui = ui;
    }

    synchronized <T> boolean submit(Callable<T> read, Consumer<T> done, Consumer<Exception> failed) {
        if (closed || busy) return false;
        busy = true;
        try {
            worker.execute(() -> {
                synchronized (this) { if (closed) return; }
                T value;
                try { value = read.call(); }
                catch (Exception error) { deliver(() -> failed.accept(error)); return; }
                deliver(() -> done.accept(value));
            });
            return true;
        } catch (RejectedExecutionException error) {
            busy = false;
            return false;
        }
    }

    private void deliver(Runnable callback) {
        synchronized (this) { if (closed) return; }
        try {
            ui.execute(() -> {
                synchronized (this) {
                    busy = false;
                    if (closed) return;
                    callback.run();
                }
            });
        } catch (RejectedExecutionException error) {
            synchronized (this) { busy = false; }
        }
    }

    synchronized void close() { closed = true; busy = false; }
}
