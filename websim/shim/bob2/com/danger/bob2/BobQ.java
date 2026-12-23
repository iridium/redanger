package com.danger.bob2;

/**
 * Bob's Journey as websim starts it (tools/bob2.mjs puts this class's name in the app's bundle).
 * The game was made for the Sidekick Slide's 320x240 screen and lays everything out from the
 * screen's size, so the screen is that size while the game is in front, and the page scales it to
 * fit the device.
 */
public class BobQ extends Bob2 {
    private static final int W = 320, H = 240;

    /** Changes the simulated screen's size; 0, 0 puts the device's own back. In host.js. */
    static native int screen(int w, int h);

    public BobQ() {
        this(screen(W, H)); // before Bob2's constructor makes its full-screen window
    }

    private BobQ(int ignored) {
        super();
        screen(0, 0);
    }

    public void resume() {
        screen(W, H);
        super.resume();
    }

    public void suspend() {
        super.suspend();
        screen(0, 0);
    }
}
