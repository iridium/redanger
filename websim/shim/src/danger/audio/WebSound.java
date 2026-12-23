package danger.audio;

/**
 * A Sound (a WAV sample, as games use for effects) played by the page with Web Audio. The
 * simulator's own SimSound needs javax.sound; the host returns one of these from
 * SimAudioManagerImpl.createSound instead. Shares WebStream's host-side player.
 */
public class WebSound extends Sound {
    private final int id = WebStream.create();
    private boolean loaded, looping, paused, doneFired;
    private int volume = 100, loops, baseRate = 11025, rate = 11025;
    private byte[] data;

    public WebSound() {
        AudioManager.addAudioObject(this);
    }

    public byte[] getData() { return data; }

    public boolean loadFromFile(byte[] wav) {
        loaded = wav != null && WebStream.loadBytes(id, wav);
        if (loaded) {
            data = wav;
            // sample rate from the "fmt " chunk
            for (int i = 12; i + 16 <= wav.length; i++) {
                if (wav[i] == 'f' && wav[i + 1] == 'm' && wav[i + 2] == 't' && wav[i + 3] == ' ') {
                    baseRate = (wav[i + 12] & 255) | (wav[i + 13] & 255) << 8 | (wav[i + 14] & 255) << 16;
                    break;
                }
            }
            rate = baseRate;
        }
        return loaded;
    }

    public boolean loadFromFrequency(int a, int b, int c, int d) { return false; }
    public boolean loadFromCustom8bit(byte[] pcm, int a, int b, int c, int d) { return false; }
    public boolean loadFromCustom16bit(short[] pcm, int a, int b, int c, int d) { return false; }
    // Tone turns looping of a Sound on and off with this; the whole sample is repeated.
    public boolean setSampleLoopPoints(int start, int end) { looping = end > start; return true; }
    public int getSampleStartLoopPoint() { return 0; }
    public int getSampleEndLoopPoint() { return 0; }
    public boolean isLoaded() { return loaded; }

    public boolean startAtOffset(int offsetMs) {
        if (!loaded) return false;
        paused = false;
        doneFired = false;
        WebStream.play(id, offsetMs, repeats());
        return true;
    }

    public void stop() {
        paused = false;
        WebStream.halt(id, false);
        super.stop();
    }

    public void pause() { if (isPlaying()) { paused = true; WebStream.halt(id, true); } }
    public void resume() { if (paused) { paused = false; WebStream.play(id, -1, repeats()); } }
    public boolean isPaused() { return paused; }
    public boolean isPlaying() { return WebStream.state(id)[0] != 0; }

    public boolean isDone() {
        boolean done = WebStream.state(id)[1] != 0;
        if (done && !doneFired) {
            doneFired = true;
            doDoneCallbackEvent();
        }
        return done;
    }

    public void destroy() {
        super.destroy();
        WebStream.free(id);
    }

    private boolean repeats() { return WebStream.repeats(id, looping, loops); }
    public void setLoopingEnabled(boolean on) { looping = on; }
    public boolean isLoopingEnabled() { return looping; }
    public void setLoops(int n) { loops = n; looping = n > 1 || n < 0; }
    public int getLoops() { return loops; }
    public void setLoopCount(int n) { loops = n; } // only counts once looping is enabled
    public int getLoopCount() { return loops; }

    public void setVolume(int v) { volume = v; WebStream.setGain(id, v); }
    public int getVolume() { return volume; }

    /** Playback sample rate in Hz: games bend a sample's pitch with it. */
    public void setRate(int hz) {
        if (hz <= 0) return;
        rate = hz;
        WebStream.setSpeed(id, (int) (hz * 1000L / baseRate));
    }
    public int getRate() { return rate; }

    public int getPlaybackLength() { return WebStream.state(id)[3]; }
    public int getPlaybackPosition() { return WebStream.state(id)[2]; }
    public void setPlaybackPosition(int ms) { setMillisecondPosition(ms); }
    public int getMillisecondPosition() { return WebStream.state(id)[2]; }
    public void setMillisecondPosition(int ms) { if (isPlaying()) WebStream.play(id, ms, repeats()); }

    public void setRouteBus(int bus) {}
    public void setPriority(int p) {}
    public int getPriority() { return 0; }
    public void setBuzzFlashEnable(boolean buzz, boolean flash) {}
    public void setBuzzFlash(boolean buzz, boolean flash) {}
    public void fadeFromToInTime(int from, int to, int ms) { setVolume(to); }
}
