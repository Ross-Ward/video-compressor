/* FOUNDRY-BUILT · MP4 Muxer — shared core engine (pure, zero dependencies).
   Our own ISO-BMFF / MP4 writer: wraps H.264 (AVC) samples from WebCodecs VideoEncoder into a
   playable .mp4 (ftyp + moov[mvhd,trak[tkhd,mdia[mdhd,hdlr,minf[vmhd,dinf,stbl[stsd(avc1+avcC),
   stts,stss,stsc,stsz,stco]]]]] + mdat). Video-only, single chunk, non-fragmented.
   UMD: window.Mp4Mux / require. Built from ISO/IEC 14496-12 + 14496-15. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Mp4Mux = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];

  function W() { this.a = []; }
  W.prototype.u8 = function (v) { this.a.push(v & 0xFF); return this; };
  W.prototype.u16 = function (v) { this.a.push((v >> 8) & 0xFF, v & 0xFF); return this; };
  W.prototype.u32 = function (v) { this.a.push((v >>> 24) & 0xFF, (v >>> 16) & 0xFF, (v >>> 8) & 0xFF, v & 0xFF); return this; };
  W.prototype.s4 = function (s) { for (let i = 0; i < 4; i++) this.a.push(s.charCodeAt(i)); return this; };
  W.prototype.raw = function (u8) { for (let i = 0; i < u8.length; i++) this.a.push(u8[i]); return this; };
  W.prototype.zeros = function (n) { for (let i = 0; i < n; i++) this.a.push(0); return this; };
  W.prototype.build = function () { return Uint8Array.from(this.a); };

  function box(type, ...children) {
    let len = 8; for (const c of children) len += c.length;
    const out = new Uint8Array(len); const dv = new DataView(out.buffer);
    dv.setUint32(0, len); out[4] = type.charCodeAt(0); out[5] = type.charCodeAt(1); out[6] = type.charCodeAt(2); out[7] = type.charCodeAt(3);
    let o = 8; for (const c of children) { out.set(c, o); o += c.length; }
    return out;
  }
  const fbHead = (version, flags) => new W().u8(version).u8((flags >> 16) & 0xFF).u8((flags >> 8) & 0xFF).u8(flags & 0xFF).build();
  function fullbox(type, version, flags, ...children) { return box(type, fbHead(version, flags), ...children); }

  function mux(opts) {
    const ts = opts.timescale || 90000;
    const w = opts.width, h = opts.height, samples = opts.samples;
    const avcC = opts.avcC; // AVCDecoderConfigurationRecord bytes (content of the avcC box)
    const totalDur = samples.reduce((a, s) => a + s.duration, 0);

    // ftyp
    const ftyp = box("ftyp", new W().s4("isom").u32(0x200).s4("isom").s4("iso2").s4("avc1").s4("mp41").build());

    // ---- stbl children ----
    const avc1 = box("avc1", new W()
      .zeros(6).u16(1)            // reserved + data_reference_index
      .zeros(16)                  // predefined/reserved
      .u16(w).u16(h)
      .u32(0x00480000).u32(0x00480000).u32(0)
      .u16(1)                     // frame_count
      .zeros(32)                  // compressorname
      .u16(0x0018).u16(0xFFFF)    // depth, pre_defined
      .build(), box("avcC", avcC));
    const stsd = fullbox("stsd", 0, 0, new W().u32(1).build(), avc1);

    // stts (run-length of durations)
    const sttsEntries = []; for (const s of samples) { const last = sttsEntries[sttsEntries.length - 1]; if (last && last.d === s.duration) last.c++; else sttsEntries.push({ c: 1, d: s.duration }); }
    const sttsW = new W().u32(sttsEntries.length); for (const e of sttsEntries) sttsW.u32(e.c).u32(e.d);
    const stts = fullbox("stts", 0, 0, sttsW.build());

    // stss (sync sample = keyframes), omit if all keyframes
    const keys = []; samples.forEach((s, i) => { if (s.key) keys.push(i + 1); });
    const stss = (keys.length && keys.length !== samples.length)
      ? fullbox("stss", 0, 0, (() => { const wr = new W().u32(keys.length); keys.forEach(k => wr.u32(k)); return wr.build(); })())
      : null;

    const stsc = fullbox("stsc", 0, 0, new W().u32(1).u32(1).u32(samples.length).u32(1).build()); // 1 chunk, N samples
    const stszW = new W().u32(0).u32(samples.length); for (const s of samples) stszW.u32(s.data.length); const stsz = fullbox("stsz", 0, 0, stszW.build());

    // stco placeholder (patched after we know mdat offset); single chunk
    const makeStbl = (chunkOffset) => box("stbl", stsd, stts, ...(stss ? [stss] : []), stsc, stsz, fullbox("stco", 0, 0, new W().u32(1).u32(chunkOffset).build()));

    const vmhd = fullbox("vmhd", 0, 1, new W().u16(0).u16(0).u16(0).u16(0).build());
    const url = fullbox("url ", 0, 1); // self-contained
    const dinf = box("dinf", fullbox("dref", 0, 0, new W().u32(1).build(), url));
    const hdlr = fullbox("hdlr", 0, 0, new W().u32(0).s4("vide").zeros(12).raw(Uint8Array.from([...("FoundryVideo"), 0].map(c => typeof c === "string" ? c.charCodeAt(0) : c))).build());
    const mdhd = fullbox("mdhd", 0, 0, new W().u32(0).u32(0).u32(ts).u32(totalDur).u16(0x55C4).u16(0).build()); // lang 'und'

    const buildTrak = (chunkOffset) => {
      const stbl = makeStbl(chunkOffset);
      const minf = box("minf", vmhd, dinf, stbl);
      const mdia = box("mdia", mdhd, hdlr, minf);
      const tkhd = fullbox("tkhd", 0, 0x000007, new W().u32(0).u32(0).u32(1).u32(0).u32(totalDur)
        .zeros(8).u16(0).u16(0).u16(0).u16(0)
        .u32(MATRIX[0]).u32(MATRIX[1]).u32(MATRIX[2]).u32(MATRIX[3]).u32(MATRIX[4]).u32(MATRIX[5]).u32(MATRIX[6]).u32(MATRIX[7]).u32(MATRIX[8])
        .u32(w << 16).u32(h << 16).build());
      return box("trak", tkhd, mdia);
    };
    const mvhd = fullbox("mvhd", 0, 0, new W().u32(0).u32(0).u32(ts).u32(totalDur).u32(0x00010000).u16(0x0100).zeros(10)
      .u32(MATRIX[0]).u32(MATRIX[1]).u32(MATRIX[2]).u32(MATRIX[3]).u32(MATRIX[4]).u32(MATRIX[5]).u32(MATRIX[6]).u32(MATRIX[7]).u32(MATRIX[8])
      .zeros(24).u32(2).build()); // next_track_id=2

    // two-pass: stco needs absolute mdat payload offset; moov size is invariant to the offset value
    let moov = box("moov", mvhd, buildTrak(0));
    const mdatSize = samples.reduce((a, s) => a + s.data.length, 0);
    const chunkOffset = ftyp.length + moov.length + 8; // 8 = mdat header
    moov = box("moov", mvhd, buildTrak(chunkOffset));

    // mdat
    const mdat = new Uint8Array(8 + mdatSize); const mdv = new DataView(mdat.buffer);
    mdv.setUint32(0, 8 + mdatSize); mdat[4] = 0x6D; mdat[5] = 0x64; mdat[6] = 0x61; mdat[7] = 0x74; // 'mdat'
    let o = 8; for (const s of samples) { mdat.set(s.data, o); o += s.data.length; }

    const out = new Uint8Array(ftyp.length + moov.length + mdat.length); let p = 0;
    out.set(ftyp, p); p += ftyp.length; out.set(moov, p); p += moov.length; out.set(mdat, p);
    return out;
  }

  return { mux };
});
