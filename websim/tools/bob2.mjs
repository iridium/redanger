// Writes public/vendor/apps/bob2.jar: "Bob's Journey: To The Center Of The Earth", lifted out of
// the SDK 4.4 simulator, where it is a built-in app. Its classes (com/danger/bob2/) run unchanged
// on DangerOS 3.4; its art is for a 320x240 screen (see shim/bob2). Its resources are the "apps.bob2" record of the
// simulator's bundle file; that record on its own is a valid /application.dat.
//
// usage: node tools/bob2.mjs <SDK 4.4 simulator.jar> <out.jar>
import { readFileSync, writeFileSync } from "node:fs";
import { inflateRawSync, inflateSync, deflateSync, crc32 } from "node:zlib";
import { Jar } from "../src/jvm/zip.js";

const [src, out] = process.argv.slice(2);
const sim = new Jar(new Uint8Array(readFileSync(src)), (b) => new Uint8Array(inflateRawSync(b)));

// A bundle file is a run of records: "BNDL", u32 length at +8, name at +48.
const dat = sim.get("sim-shuriken.dat");
const dv = new DataView(dat.buffer, dat.byteOffset, dat.byteLength);
let bundle = null;
for (let p = 0; p + 112 <= dat.length && dv.getUint32(p) === 0x424e444c;) {
  const len = dv.getUint32(p + 8, true);
  const name = new TextDecoder().decode(dat.subarray(p + 48, p + 112)).split("\0")[0];
  if (name === "apps.bob2") bundle = dat.subarray(p, p + len);
  p += len;
}
if (!bundle) throw new Error("apps.bob2 not found in sim-shuriken.dat");

// Start the game through our subclass of its main class (same length, so patched in place).
bundle = Buffer.from(bundle);
const main = bundle.indexOf("com.danger.bob2.Bob2");
if (main < 0) throw new Error("main class name not found in the bundle");
bundle.write("com.danger.bob2.BobQ", main, "latin1");
shrinkSplash(bundle);

// The game's picture in the launcher is 196x208, for the Slide; 3.4 gives it 148x136. Scale it to
// that width and keep the bottom, where Bob is (the top is behind the title).
function shrinkSplash(b) {
  const [W, H, w, h] = [196, 208, 148, 136];
  const magic = Buffer.from("89504e470d0a1a0a", "hex");
  let at = b.indexOf(magic);
  while (at >= 0 && !(b.readUInt32BE(at + 16) === W && b.readUInt32BE(at + 20) === H))
    at = b.indexOf(magic, at + 8);
  if (at < 0 || b[at + 24] !== 8 || b[at + 25] !== 6) throw new Error("splash image not found");
  const idat = [];
  let p = at + 8;
  for (let type = ""; type !== "IEND";) {
    const len = b.readUInt32BE(p);
    type = b.toString("latin1", p + 4, p + 8);
    if (type === "IDAT") idat.push(b.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  // undo the PNG row filters
  const raw = inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let i = 0; i < W * 4; i++) {
      const left = i >= 4 ? px[y * W * 4 + i - 4] : 0;
      const up = y ? px[(y - 1) * W * 4 + i] : 0;
      const diag = y && i >= 4 ? px[(y - 1) * W * 4 + i - 4] : 0;
      const e = left + up - diag;
      const [dl, du, dd] = [Math.abs(e - left), Math.abs(e - up), Math.abs(e - diag)];
      const paeth = dl <= du && dl <= dd ? left : du <= dd ? up : diag;
      const guess = [0, left, up, (left + up) >> 1, paeth][raw[y * (W * 4 + 1)]];
      px[y * W * 4 + i] = raw[y * (W * 4 + 1) + 1 + i] + guess;
    }
  const k = W / w; // average the source pixels under each new one
  const skip = Math.round(H / k) - h;
  const out = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0, 0];
      let area = 0;
      const [x0, x1, y0, y1] = [
        x * k,
        (x + 1) * k,
        (y + skip) * k,
        Math.min(H, (y + skip + 1) * k),
      ];
      for (let sy = Math.floor(y0); sy < y1; sy++)
        for (let sx = Math.floor(x0); sx < x1 && sx < W; sx++) {
          const cover =
            (Math.min(x1, sx + 1) - Math.max(x0, sx)) * (Math.min(y1, sy + 1) - Math.max(y0, sy));
          const o = (sy * W + sx) * 4;
          area += cover;
          for (let c = 0; c < 3; c++) sum[c] += px[o + c] * px[o + 3] * cover;
          sum[3] += px[o + 3] * cover;
        }
      const o = y * (w * 4 + 1) + 1 + x * 4;
      // the screen is 16-bit, and rounding to that packs much better
      const bits = [0xf8, 0xfc, 0xf8];
      for (let c = 0; c < 3; c++) out[o + c] = sum[3] ? Math.round(sum[c] / sum[3]) & bits[c] : 0;
      out[o + 3] = Math.round(sum[3] / area);
    }
  // PNG's "up" row filter: store the difference from the row above
  const row = w * 4 + 1;
  for (let y = h - 1; y >= 0; y--) {
    out[y * row] = 2;
    if (y) for (let i = 1; i < row; i++) out[y * row + i] -= out[(y - 1) * row + i];
  }
  const chunk = (type, data) => {
    const c = Buffer.alloc(12 + data.length);
    c.writeUInt32BE(data.length);
    c.write(type, 4, "latin1");
    data.copy(c, 8);
    c.writeUInt32BE(crc32(c.subarray(4, 8 + data.length)), 8 + data.length);
    return c;
  };
  const ihdr = Buffer.from(b.subarray(at + 16, at + 29));
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[12] = 0; // not interlaced
  const png = Buffer.concat([
    magic,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(out, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  if (png.length > p - at) throw new Error("the smaller splash image doesn't fit");
  b.fill(0, at, p); // the resource keeps its length; what follows IEND is ignored
  png.copy(b, at);
}

const files = [["application.dat", bundle]];
for (const name of sim.entries.keys())
  if (name.startsWith("com/danger/bob2/") && name.endsWith(".class"))
    files.push([name, sim.get(name)]);

// Stored (uncompressed) zip.
const parts = [];
const central = [];
let offset = 0;
for (const [name, data] of files) {
  const n = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(10, 4);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(n.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(10, 4);
  cd.writeUInt16LE(10, 6);
  cd.writeUInt32LE(crc, 16);
  cd.writeUInt32LE(data.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(n.length, 28);
  cd.writeUInt32LE(offset, 42);
  parts.push(local, n, data);
  central.push(cd, n);
  offset += 30 + n.length + data.length;
}
const cdSize = central.reduce((a, b) => a + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cdSize, 12);
end.writeUInt32LE(offset, 16);
writeFileSync(out, Buffer.concat([...parts, ...central, end]));
console.log(`${out}: ${files.length - 1} classes + application.dat (${bundle.length} bytes)`);
