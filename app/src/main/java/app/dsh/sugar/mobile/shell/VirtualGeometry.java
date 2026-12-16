package app.dsh.sugar.mobile.shell;

/** Keep the phone's portrait aspect and approximate dp width at a bounded capture cost. */
final class VirtualGeometry {
    static final int WIDTH = 720;
    final int height, dpi;

    VirtualGeometry(int widthPx, int heightPx, int densityDpi) {
        int shortSide = Math.min(widthPx, heightPx);
        int longSide = Math.max(widthPx, heightPx);
        if (shortSide <= 0 || densityDpi <= 0) {
            height = 1280;
            dpi = 300;
            return;
        }
        // Keep portrait apps usable on unfolded/tablet displays. Even the tallest
        // noisy RGBA frame must fit in the helper's 8 MiB base64 envelope.
        height = Math.max(1280, Math.min(1680, 2 * Math.round(WIDTH * .5f * longSide / shortSide)));
        dpi = Math.max(240, Math.min(340, Math.round(WIDTH * (float) densityDpi / shortSide)));
    }
}
