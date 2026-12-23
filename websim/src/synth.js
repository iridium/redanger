// Turns the audio formats DangerOS apps carry, but browsers can't decode, into PCM WAV:
//   MIDI       rendered with the simulator's own instrument bank (audio/bank/dangerBank.dls)
//   IMA ADPCM  WAV files (format tag 17), the usual format for game sound effects
//   RMF        Beatnik's format: a MIDI file, compressed and scrambled, with its own instruments

const RATE = 22050;
const tag = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/**
 * bytes -> {data, loop}, or null if the format isn't supported. data is something a browser can
 * decode; loop is [start, end] in seconds for music that repeats a part of itself forever.
 */
export function toPlayable(bytes, getBank) {
  if (bytes.length < 12) return null;
  const magic = tag(bytes, 0);
  if (magic === "MThd") return renderMidi(bytes, getBank());
  if (magic === "IREZ") return renderRmf(bytes, getBank());
  if (magic === "RIFF") return { data: decodeAdpcm(bytes) || bytes, loop: null };
  return { data: bytes, loop: null };
}

function* chunks(b, o, end) {
  const dv = view(b);
  while (o + 8 <= end) {
    const size = dv.getUint32(o + 4, true);
    yield [tag(b, o), o + 8, Math.min(size, end - o - 8)];
    o += 8 + size + (size & 1);
  }
}

function wav(channels, rate) {
  const n = channels[0].length;
  const nc = channels.length;
  const out = new Uint8Array(44 + n * nc * 2);
  const dv = view(out);
  const str = (o, s) => [...s].forEach((c, i) => (out[o + i] = c.charCodeAt(0)));
  str(0, "RIFF");
  dv.setUint32(4, out.length - 8, true);
  str(8, "WAVEfmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, nc, true);
  dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * nc * 2, true);
  dv.setUint16(32, nc * 2, true);
  dv.setUint16(34, 16, true);
  str(36, "data");
  dv.setUint32(40, n * nc * 2, true);
  for (let i = 0, o = 44; i < n; i++)
    for (let c = 0; c < nc; c++, o += 2)
      dv.setInt16(o, Math.max(-32768, Math.min(32767, channels[c][i] * 32767)), true);
  return out;
}

// --- IMA ADPCM ---------------------------------------------------------------------------------

const INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];
const STEP = [7];
for (const s of [
  8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80,
  88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544,
  598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749,
  3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635,
  13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
])
  STEP.push(s);

function adpcmStep(state, code) {
  const step = STEP[state.idx];
  let diff = step >> 3;
  if (code & 1) diff += step >> 2;
  if (code & 2) diff += step >> 1;
  if (code & 4) diff += step;
  state.v = Math.max(-32768, Math.min(32767, code & 8 ? state.v - diff : state.v + diff));
  state.idx = Math.max(0, Math.min(88, state.idx + INDEX[code & 7]));
  return state.v / 32768;
}

function decodeAdpcm(b) {
  const dv = view(b);
  let fmt = null,
    data = null;
  for (const [id, o, n] of chunks(b, 12, b.length)) {
    if (id === "fmt ")
      fmt = {
        tag: dv.getUint16(o, true),
        channels: dv.getUint16(o + 2, true),
        rate: dv.getUint32(o + 4, true),
        block: dv.getUint16(o + 12, true),
      };
    else if (id === "data") data = b.subarray(o, o + n);
  }
  if (!fmt || !data || fmt.tag !== 17 || fmt.channels !== 1) return null;
  const out = [];
  const d = view(data);
  for (let p = 0; p + 4 <= data.length; p += fmt.block) {
    const state = { v: d.getInt16(p, true), idx: Math.min(88, data[p + 2]) };
    out.push(state.v / 32768);
    const end = Math.min(p + fmt.block, data.length);
    for (let q = p + 4; q < end; q++)
      out.push(adpcmStep(state, data[q] & 15), adpcmStep(state, data[q] >> 4));
  }
  return wav([out], fmt.rate);
}

// --- DLS instrument bank -----------------------------------------------------------------------

export function parseDls(b) {
  const dv = view(b);
  const list = (o, n) => [...chunks(b, o + 4, o + n)];
  const wsmp = (o) => {
    const size = dv.getUint32(o, true);
    const s = {
      unity: dv.getUint16(o + 4, true),
      fine: dv.getInt16(o + 6, true),
      gain: 10 ** (dv.getInt32(o + 8, true) / 655360 / 20),
      loop: null,
    };
    if (dv.getUint32(o + 16, true))
      s.loop = [dv.getUint32(o + size + 8, true), dv.getUint32(o + size + 12, true)];
    return s;
  };
  // Only the volume envelope (EG1) and pan are used from the articulation data.
  const articulation = (o, n) => {
    const art = {};
    for (const [id, p, len] of list(o, n)) {
      if (id !== "art1" && id !== "art2") continue;
      const size = dv.getUint32(p, true);
      const count = dv.getUint32(p + 4, true);
      for (let i = 0, q = p + size; i < count && q + 12 <= p + len; i++, q += 12) {
        if (dv.getUint16(q, true) || dv.getUint16(q + 2, true)) continue; // has a modulator
        const scale = dv.getInt32(q + 8, true);
        const secs = scale === -0x80000000 ? 0 : 2 ** (scale / 65536 / 1200);
        const dest = dv.getUint16(q + 4, true);
        if (dest === 0x206) art.attack = secs;
        else if (dest === 0x207) art.decay = secs;
        else if (dest === 0x209) art.release = secs;
        else if (dest === 0x20a) art.sustain = Math.max(0, Math.min(1, scale / 65536 / 1000));
        else if (dest === 0x20c) art.hold = secs;
        else if (dest === 0x004) art.pan = scale / 65536 / 500;
      }
    }
    return art;
  };
  const instruments = [];
  const waves = new Map(); // offset in the wave pool -> wave
  let cues = [];
  for (const [id, o, n] of chunks(b, 12, b.length)) {
    if (id === "ptbl") {
      const size = dv.getUint32(o, true);
      for (let i = 0; i < dv.getUint32(o + 4, true); i++)
        cues.push(dv.getUint32(o + size + i * 4, true));
    } else if (id === "LIST" && tag(b, o) === "lins") {
      for (const [, io, inn] of list(o, n)) {
        const ins = { regions: [], art: {} };
        for (const [cid, p, len] of list(io, inn)) {
          if (cid === "insh") {
            const bank = dv.getUint32(p + 4, true);
            ins.drums = bank >>> 31 === 1 || ((bank >> 8) & 127) === 120;
            ins.bank = bank & 127;
            ins.program = dv.getUint32(p + 8, true) & 127;
          } else if (cid === "LIST" && /^lar/.test(tag(b, p))) ins.art = articulation(p, len);
          else if (cid === "LIST" && tag(b, p) === "lrgn")
            for (const [, rp, rlen] of list(p, len)) {
              const r = { art: null, sample: null };
              for (const [rid, q, qlen] of list(rp, rlen)) {
                if (rid === "rgnh") {
                  r.keys = [dv.getUint16(q, true), dv.getUint16(q + 2, true)];
                  r.vels = [dv.getUint16(q + 4, true), dv.getUint16(q + 6, true)];
                  r.group = dv.getUint16(q + 10, true);
                } else if (rid === "wsmp") r.sample = wsmp(q);
                else if (rid === "wlnk") r.cue = dv.getUint32(q + 8, true);
                else if (rid === "LIST" && /^lar/.test(tag(b, q))) r.art = articulation(q, qlen);
              }
              ins.regions.push(r);
            }
        }
        instruments.push(ins);
      }
    } else if (id === "LIST" && tag(b, o) === "wvpl") {
      for (const [, wo, wn] of list(o, n)) {
        const w = { sample: { unity: 60, fine: 0, gain: 1, loop: null } };
        let bits = 8;
        for (const [cid, p, len] of list(wo, wn)) {
          if (cid === "fmt ") {
            w.rate = dv.getUint32(p + 4, true);
            bits = dv.getUint16(p + 14, true);
          } else if (cid === "wsmp") w.sample = wsmp(p);
          else if (cid === "data") {
            w.data = new Float32Array(bits === 16 ? len >> 1 : len);
            for (let i = 0; i < w.data.length; i++)
              w.data[i] =
                bits === 16 ? dv.getInt16(p + i * 2, true) / 32768 : (b[p + i] - 128) / 128;
          }
        }
        waves.set(wo - 8 - (o + 4), w);
      }
    }
  }
  for (const ins of instruments)
    for (const r of ins.regions) {
      r.wave = waves.get(cues[r.cue]);
      r.sample = r.sample || r.wave?.sample;
      r.art = r.art && Object.keys(r.art).length ? r.art : ins.art;
    }
  return instruments;
}

// --- MIDI --------------------------------------------------------------------------------------

function parseMidi(b) {
  const dv = view(b);
  const division = dv.getUint16(12);
  const events = [];
  let order = 0;
  let o = 8 + dv.getUint32(4);
  while (o + 8 <= b.length) {
    const end = Math.min(b.length, o + 8 + dv.getUint32(o + 4));
    const isTrack = tag(b, o) === "MTrk";
    let p = o + 8,
      tick = 0,
      status = 0;
    const varlen = () => {
      let v = 0,
        c;
      do {
        c = b[p++];
        v = (v << 7) | (c & 127);
      } while (c & 128 && p < end);
      return v;
    };
    while (isTrack && p < end) {
      tick += varlen();
      if (b[p] & 128) status = b[p++];
      if (status === 0xff) {
        const type = b[p++];
        const n = varlen();
        if (type === 0x51)
          events.push({ tick, order: order++, tempo: (b[p] << 16) | (b[p + 1] << 8) | b[p + 2] });
        // Beatnik's loop markers
        if (type === 6) {
          const text = String.fromCharCode(...b.subarray(p, p + n)).toLowerCase();
          if (/^loopstart/.test(text)) events.push({ tick, order: order++, mark: "start" });
          if (/^loopend/.test(text)) events.push({ tick, order: order++, mark: "end" });
        }
        p += n;
        if (type === 0x2f) break;
      } else if (status === 0xf0 || status === 0xf7) {
        const n = varlen();
        p += n;
      } else {
        const kind = status >> 4;
        const a = b[p++];
        const c = kind === 12 || kind === 13 ? 0 : b[p++];
        events.push({ tick, order: order++, kind, ch: status & 15, a, c });
      }
    }
    // a track's end counts even after its last note
    events.push({ tick, order: order++ });
    o = end;
  }
  // At the same instant, instrument and controller changes apply to notes that start then, even
  // when the file has them after the note.
  const late = (e) => (e.kind === 9 && e.c ? 1 : 0);
  events.sort((x, y) => x.tick - y.tick || late(x) - late(y) || x.order - y.order);
  let tempo = 500000,
    last = 0,
    time = 0;
  for (const e of events) {
    time +=
      division & 0x8000
        ? (e.tick - last) / ((256 - (division >> 8)) * (division & 255))
        : ((e.tick - last) * tempo) / 1e6 / division;
    last = e.tick;
    e.time = time;
    if (e.tempo) tempo = e.tempo;
  }
  const start = events.find((e) => e.mark === "start");
  const end = start && events.find((e) => e.mark === "end" && e.time > start.time);
  return { events, length: time, loop: end ? [start.time, end.time] : null };
}

// Music that loops from `start` to `end`: what sounds just after `end` is the beginning of the
// loop plus whatever is still ringing from before it. So play on a little past the end, into the
// second time round, and loop from the same distance after `start` instead: the jump back then
// lands on the same sound.
function unrollLoop({ events, loop: [start, end] }) {
  const over = Math.min(LOOP_OVERLAP, end - start);
  const out = events.filter((e) => e.time < end);
  for (let ch = 0; ch < 16; ch++) out.push({ time: end, kind: 11, ch, a: 123, c: 0 });
  for (const e of events)
    if (e.time >= start && e.time < start + over && e.time < end)
      out.push({ ...e, time: e.time - start + end });
  return { events: out, length: end + over, loop: [start + over, end + over] };
}

const MAX_SECONDS = 600;
const LOOP_OVERLAP = 2; // seconds, see unrollLoop
const TAIL = 1; // longest a note may ring after the end of the tune, in seconds

/** `own`: instruments that come with the song (RMF), in place of the bank's where they match. */
export function renderMidi(bytes, bank, own = []) {
  let song = parseMidi(bytes);
  if (song.loop) song = unrollLoop(song);
  const { events, length, loop } = song;
  const total = Math.ceil((Math.min(length, MAX_SECONDS) + (loop ? 0 : TAIL)) * RATE);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const channels = Array.from({ length: 16 }, () => ({
    program: 0,
    bank: 0,
    msb: 0,
    volume: 100,
    expression: 127,
    pan: 64,
    bend: 0,
    range: 2,
    rpn: 0x3fff,
    pedal: false,
  }));
  let voices = [];

  const find = (ch, key, vel) => {
    const c = channels[ch];
    const melodic = (i) => !i.drums && i.program === c.program;
    const mine = own.find((i) => i.program === c.program && i.msb === c.msb && ch !== 9);
    const ins = mine
      ? mine
      : ch === 9
        ? bank.find((i) => i.drums)
        : bank.find((i) => melodic(i) && i.bank === c.bank) ||
          bank.find((i) => melodic(i) && i.bank === 0) ||
          bank.find((i) => !i.drums && i.program === 0 && i.bank === 0);
    return ins?.regions.filter(
      (r) =>
        r.wave?.data &&
        key >= r.keys[0] &&
        key <= r.keys[1] &&
        (r.vels[1] === 0 || (vel >= r.vels[0] && vel <= r.vels[1])),
    );
  };
  const release = (v) => {
    if (!v.released) v.released = true;
  };
  const mix = (from, to) => {
    for (const v of voices) {
      const c = channels[v.ch];
      const amp = v.gain * ((c.volume * c.expression) / 16129) ** 2;
      const pan = Math.max(0, Math.min(1, c.pan / 127 + v.pan / 2));
      const l = amp * Math.cos((pan * Math.PI) / 2);
      const r = amp * Math.sin((pan * Math.PI) / 2);
      const step = v.step * 2 ** ((c.bend * c.range) / 12);
      const { data, loop } = v;
      for (let i = from; i < to; i++) {
        // envelope: linear attack, then decay and release at a constant number of dB per second
        if (v.released) v.env *= v.releaseMul;
        else if (v.age < v.attack) v.env = (v.age + 1) / v.attack;
        else if (v.age >= v.attack + v.hold && v.env > v.sustain)
          v.env = Math.max(v.sustain, v.env * v.decayMul);
        else v.env *= v.fade;
        v.age++;
        if (v.env < 0.0003 && (v.released || v.age > v.attack)) {
          v.dead = true;
          break;
        }
        const n = v.pos | 0;
        if (n >= data.length) {
          v.dead = true;
          break;
        }
        const next = loop && n + 1 >= loop[0] + loop[1] ? loop[0] : n + 1;
        const s0 = data[n];
        const s = (s0 + ((next < data.length ? data[next] : 0) - s0) * (v.pos - n)) * v.env;
        left[i] += s * l;
        right[i] += s * r;
        v.pos += step;
        if (loop) while (v.pos >= loop[0] + loop[1]) v.pos -= loop[1];
      }
    }
    voices = voices.filter((v) => !v.dead);
  };

  let at = 0;
  const perSecond = (secs) => (secs > 0.001 ? 10 ** (-96 / 20 / (secs * RATE)) : 0);
  for (const e of events) {
    const t = Math.min(total, Math.round(e.time * RATE));
    if (t > at) {
      mix(at, t);
      at = t;
    }
    if (e.kind === undefined) continue;
    const c = channels[e.ch];
    if (e.kind === 8 || (e.kind === 9 && !e.c)) {
      for (const v of voices)
        if (v.ch === e.ch && v.key === e.a && !v.released) {
          if (c.pedal) v.pedal = true;
          else release(v);
        }
    } else if (e.kind === 9) {
      for (const r of find(e.ch, e.a, e.c) || []) {
        if (r.group)
          for (const v of voices) if (v.ch === e.ch && v.group === r.group) v.dead = true;
        const s = r.sample;
        const loop =
          s.loop && s.loop[1] > 0 && s.loop[0] + s.loop[1] <= r.wave.data.length ? s.loop : null;
        voices.push({
          ch: e.ch,
          key: e.a,
          group: r.group,
          data: r.wave.data,
          loop,
          pos: 0,
          age: 0,
          env: 0,
          step: (2 ** ((e.a - s.unity + s.fine / 100) / 12) * r.wave.rate) / RATE,
          gain: 0.35 * s.gain * (e.c / 127) ** 2,
          pan: r.art.pan || 0,
          fade: r.art.fade ? 2 ** (-1 / (r.art.fade * RATE)) : 1,
          attack: Math.max(1, Math.round((r.art.attack || 0) * RATE)),
          hold: (r.art.hold || 0) * RATE,
          sustain: r.art.sustain ?? 1,
          decayMul: perSecond(r.art.decay || 0),
          releaseMul: perSecond(Math.max(0.02, r.art.release || 0)),
          released: false,
        });
      }
    } else if (e.kind === 12) c.program = e.a;
    else if (e.kind === 14) c.bend = ((e.c << 7) + e.a - 8192) / 8192;
    else if (e.kind === 11) {
      if (e.a === 32) c.bank = e.c;
      else if (e.a === 0) c.msb = e.c;
      else if (e.a === 7) c.volume = e.c;
      else if (e.a === 10) c.pan = e.c;
      else if (e.a === 11) c.expression = e.c;
      else if (e.a === 101) c.rpn = (c.rpn & 127) | (e.c << 7);
      else if (e.a === 100) c.rpn = (c.rpn & 0x3f80) | e.c;
      else if (e.a === 6 && c.rpn === 0) c.range = e.c;
      else if (e.a === 64) {
        c.pedal = e.c >= 64;
        if (!c.pedal) for (const v of voices) if (v.ch === e.ch && v.pedal) release(v);
      } else if (e.a === 120 || e.a === 123) for (const v of voices) if (v.ch === e.ch) release(v);
    }
  }
  voices.forEach(release);
  mix(at, total);

  let end = total;
  while (end > length * RATE && Math.abs(left[end - 1]) + Math.abs(right[end - 1]) < 0.001) end--;
  end = Math.max(end, 1);
  let peak = 0;
  for (let i = 0; i < end; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  if (peak > 1)
    for (let i = 0; i < end; i++) {
      left[i] /= peak;
      right[i] /= peak;
    }
  return { data: wav([left.subarray(0, end), right.subarray(0, end)], RATE), loop };
}

// --- RMF ---------------------------------------------------------------------------------------

// Resources whose type starts with "e" are scrambled with a running key.
function descramble(b) {
  const out = new Uint8Array(b.length);
  let key = 56549;
  for (let i = 0; i < b.length; i++) {
    out[i] = b[i] ^ (key >> 8);
    key = ((b[i] + key) * 52845 + 22719) & 0xffff;
  }
  return out;
}

// LZSS: 0xff, 24-bit size, then groups of eight items led by a flag byte (lowest bit first): a 1
// is a literal byte, a 0 is a 16-bit copy of (top 4 bits + 3) bytes from (low 12 bits - 4096) back.
function unpack(b) {
  const out = new Uint8Array((b[1] << 16) | (b[2] << 8) | b[3]);
  let n = 0;
  for (let p = 4; p < b.length && n < out.length;) {
    const flags = b[p++];
    for (let bit = 0; bit < 8 && p < b.length && n < out.length; bit++) {
      if ((flags >> bit) & 1) out[n++] = b[p++];
      else {
        const from = n + (((b[p] & 15) << 8) | b[p + 1]) - 4096;
        const len = (b[p] >> 4) + 3;
        p += 2;
        for (let i = 0; i < len && n < out.length; i++) out[n++] = out[from + i] || 0;
      }
    }
  }
  return out;
}

// A Mac "snd " resource holding mono IMA 4:1 packets of 64 samples.
function decodeSnd(b) {
  const dv = view(b);
  const h = 20; // sound header, after the resource's command list
  if (dv.getUint16(0) !== 1 || b[h + 20] !== 0xfe || tag(b, h + 40) !== "ima4") return null;
  if (dv.getUint32(h + 4) !== 1) return null;
  const packets = dv.getUint32(h + 22);
  const data = new Float32Array(packets * 64);
  let p = h + 64; // right after the header; the file may have a couple of spare bytes at the end
  if (p + packets * 34 > b.length) return null;
  for (let k = 0, n = 0; k < packets; k++, p += 34) {
    const state = { v: dv.getInt16(p) & ~127, idx: Math.min(88, b[p + 1] & 127) };
    for (let q = p + 2; q < p + 34; q++) {
      data[n++] = adpcmStep(state, b[q] & 15);
      data[n++] = adpcmStep(state, b[q] >> 4);
    }
  }
  const start = dv.getUint32(h + 12);
  const end = Math.min(dv.getUint32(h + 16), data.length);
  return {
    data,
    rate: dv.getUint32(h + 8) / 65536,
    unity: b[h + 21],
    loop: end - start > 1 ? [start, end - start] : null,
  };
}

// An instrument resource: one sound and a volume envelope of (level, microseconds, type) steps.
function decodeInst(b, id, sounds) {
  const dv = view(b);
  const wave = sounds.get(dv.getInt16(0));
  if (!wave) return null;
  const root = b[6] & 8 ? dv.getInt16(8) : 0;
  let gain = b[5] & 64 ? dv.getInt16(10) / 100 : 1;
  const art = { release: 0.06 };
  let at = -1;
  for (let i = 12; i + 4 < b.length; i++) if (tag(b, i) === "ADSR") at = i + 4;
  if (at > 0) {
    const steps = [];
    for (let i = 0, p = at + 1; i < b[at] && p + 12 <= b.length; i++, p += 12)
      steps.push([dv.getInt32(p), dv.getInt32(p + 4) / 1e6, tag(b, p + 8)]);
    const lines = steps.filter((s) => s[2] === "LINE");
    const peak = Math.max(1, ...lines.map((s) => s[0]));
    // The bank has nothing above full level, and these samples are already at full scale; the
    // 300% or so that songs ask for would drown everything else.
    gain = Math.min(1, (gain * peak) / 4096);
    if (lines.length) {
      art.attack = lines[0][1];
      art.sustain = lines.at(-1)[0] / peak;
      art.decay = lines.at(-1)[1] * 8; // to its level in about that time
    }
    const sustain = steps.find((s) => s[2] === "SUST");
    if (sustain?.[0] < 0) art.fade = -sustain[0] / 1e6; // keeps fading while held
    const last = steps.find((s) => s[2] === "LAST");
    if (last) art.release = Math.max(0.02, last[1]);
  }
  return {
    program: id & 127,
    msb: id >> 8,
    regions: [
      {
        keys: [0, 127],
        vels: [0, 127],
        group: 0,
        wave,
        sample: { unity: root || wave.unity, fine: 0, gain, loop: wave.loop },
        art,
      },
    ],
  };
}

function renderRmf(b, bank) {
  const dv = view(b);
  const sounds = new Map();
  const insts = [];
  let midi = null;
  for (let i = 0, p = 12; i < dv.getUint32(8) && p + 13 < b.length; i++) {
    const type = tag(b, p + 4);
    const id = dv.getInt32(p + 8);
    const q = p + 13 + b[p + 12]; // after the name
    let data = b.slice(q + 4, q + 4 + dv.getUint32(q));
    if (type === "esnd" || type === "ecmi" || type === "emid") data = descramble(data);
    if (type === "ecmi" || type === "cmid") data = unpack(data);
    if (/^(ecmi|cmid|emid|Midi|MIDI)$/.test(type)) midi = midi || data;
    else if (type === "esnd" || type === "snd ") sounds.set(id, decodeSnd(data));
    else if (type === "INST") insts.push([data, id]);
    const next = dv.getUint32(p);
    if (next <= p) break;
    p = next;
  }
  if (!midi || tag(midi, 0) !== "MThd") return null;
  return renderMidi(midi, bank, insts.map(([d, id]) => decodeInst(d, id, sounds)).filter(Boolean));
}
