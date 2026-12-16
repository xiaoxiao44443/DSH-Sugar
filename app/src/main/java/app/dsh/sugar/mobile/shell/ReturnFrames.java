package app.dsh.sugar.mobile.shell;

/** A moved task can be on the right display while SurfaceFlinger still shows its
 * old, full-size buffer. Only gate the first capture after an actual handoff. */
final class ReturnFrames {
    private long since = -1;
    private static final long SETTLE_MS = 360, QUIET_MS = 120, MAX_MS = 650;

    void begin(long beforeMove) { since = beforeMove; }

    long waitMs(long now, long latest) {
        if (since < 0) return 0;
        if (latest <= since) return Long.MAX_VALUE;
        long ready = Math.min(since + MAX_MS, Math.max(since + SETTLE_MS, latest + QUIET_MS));
        if (now < ready) return ready - now;
        since = -1;
        return 0;
    }
}
