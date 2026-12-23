package danger.audio;

/**
 * A Sequence (a MIDI file: music, ringtones, jingles) played by the page with Web Audio. The host
 * renders it to samples with the simulator's own instrument bank when it is loaded
 * (src/synth.js), so from here on it is played like a WebStream. Live MIDI (noteOn and
 * friends) is not played.
 */
public class WebSequence extends Sequence {
    private final int id = WebStream.create();
    private boolean loaded, looping, paused, doneFired;
    private int volume = 100, loops, cents, tempo = 100;
    private byte[] data;

    public WebSequence() {
        AudioManager.addAudioObject(this);
    }

    public String getTitle() { return ""; }
    public byte[] getData() { return data; }
    public int getType() { return 1; }

    public boolean loadFromData(byte[] midi) {
        loaded = midi != null && WebStream.loadBytes(id, midi);
        if (loaded) data = midi;
        return loaded;
    }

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

    // Pitch is shifted by playing the rendered samples faster or slower, which also shifts tempo.
    private void speed() {
        WebStream.setSpeed(id, (int) (1000 * Math.pow(2, cents / 1200.0) * tempo / 100));
    }
    public void setTranspose(int semitones) { cents = semitones * 100; speed(); }
    public int getTranspose() { return cents / 100; }
    public void setTuning(int c) { cents = c; speed(); }
    public int getTuning() { return cents; }
    public void setMasterTempo(int percent) { if (percent > 0) { tempo = percent; speed(); } }
    public int getMasterTempo() { return tempo; }

    public int getMillisecondLength() { return WebStream.state(id)[3]; }
    public int getMillisecondPosition() { return WebStream.state(id)[2]; }
    public void setMillisecondPosition(int ms) { if (isPlaying()) WebStream.play(id, ms, repeats()); }

    public boolean areMidiEventsPending() { return false; }
    public void setRouteBus(int bus) {}
    public void setPriority(int p) {}
    public int getPriority() { return 0; }
    public void setBuzzFlashEnable(boolean buzz, boolean flash) {}
    public void setBuzzFlash(boolean buzz, boolean flash) {}
    public void fadeFromToInTime(int from, int to, int ms) { setVolume(to); }

    public void muteTrack(byte t) {}
    public void unmuteTrack(byte t) {}
    public void getTrackMuteStatus(boolean[] out) {}
    public void soloTrack(byte t) {}
    public void unSoloTrack(byte t) {}
    public void getSoloTrackStatus(boolean[] out) {}
    public void allowChannelTranspose(byte c, boolean on) {}
    public boolean doesChannelAllowTranspose(byte c) { return c != 9; }
    public void muteChannel(byte c) {}
    public void unmuteChannel(byte c) {}
    public void getChannelMuteStatus(boolean[] out) {}
    public void soloChannel(byte c) {}
    public void unSoloChannel(byte c) {}
    public void getChannelSoloStatus(boolean[] out) {}
    public boolean loadInstrument(int i) { return true; }
    public boolean unloadInstrument(int i) { return true; }
    public boolean isInstrumentLoaded(int i) { return true; }
    public boolean loadInstrument(byte a, byte b, byte c) { return true; }
    public boolean unloadInstrument(byte a, byte b, byte c) { return true; }
    public boolean isInstrumentLoaded(byte a, byte b, byte c) { return true; }
    public int translateBankProgramToInstrument(byte a, byte b, byte c, byte d) { return c & 255; }
    public byte getControlValue(byte c, byte n) { return 0; }
    public byte getProgram(byte c) { return 0; }
    public byte getBank(byte c) { return 0; }
    public byte getPitchBendLSB(byte c) { return 0; }
    public byte getPitchBendMSB(byte c) { return 64; }
    public void parseMidiData(byte a, byte b, byte c, byte d, int t) {}
    public void noteOff(byte c, byte n, byte v, int t) {}
    public void noteOnWithLoad(byte c, byte n, byte v, int t) {}
    public void noteOn(byte c, byte n, byte v, int t) {}
    public void controlChange(byte c, byte n, byte v, int t) {}
    public void programBankChange(byte c, byte p, byte b, int t) {}
    public void programBankChange(byte c, byte p, byte b, byte b2, int t) {}
    public void programChange(byte c, byte p, int t) {}
    public void pitchBend(byte c, byte l, byte m, int t) {}
    public void allNotesOff(int t) {}
}
