/* FOUNDRY-BUILT · Video encode helper (zero dependencies; pairs with Mp4Mux).
   Encodes canvas frames to H.264 (WebCodecs VideoEncoder) and muxes them into MP4 with our own
   Mp4Mux. One drawFrame(i) callback drives every tool (seek-and-draw, or synthesize). Video-only.
   UMD: window.FoundryVideo / require. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(root.Mp4Mux || (typeof require === "function" ? require("./_mp4mux.js") : null));
  else root.FoundryVideo = factory(root.Mp4Mux);
})(typeof self !== "undefined" ? self : this, function (Mp4Mux) {
  "use strict";
  const supported = () => typeof self !== "undefined" && "VideoEncoder" in self;

  // canvas: target (even dims enforced), fps, frameCount, drawFrame(i)->Promise|void, onProgress(0..1)
  async function framesToMp4(canvas, fps, frameCount, drawFrame, onProgress) {
    if (!supported()) throw new Error("WebCodecs VideoEncoder isn't supported in this browser — use WebM.");
    if (canvas.width % 2) canvas.width -= 1;   // H.264 requires even dimensions
    if (canvas.height % 2) canvas.height -= 1;
    const ow = canvas.width, oh = canvas.height;
    const samples = []; let avcC = null, err = null;
    const enc = new VideoEncoder({
      output: (chunk, meta) => {
        if (meta && meta.decoderConfig && meta.decoderConfig.description && !avcC) avcC = new Uint8Array(meta.decoderConfig.description);
        const b = new Uint8Array(chunk.byteLength); chunk.copyTo(b);
        samples.push({ data: b, duration: Math.round(1e6 / fps), cts: 0, key: chunk.type === "key" });
      },
      error: e => { err = e; }
    });
    const cfg = { codec: "avc1.42E01E", width: ow, height: oh, bitrate: 4_000_000, framerate: fps, avc: { format: "avc" } };
    const sup = await VideoEncoder.isConfigSupported(cfg);
    if (!sup.supported) throw new Error("H.264 encoding isn't available here — use WebM.");
    enc.configure(cfg);
    for (let i = 0; i < frameCount; i++) {
      if (err) throw err;
      await drawFrame(i);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps) });
      enc.encode(frame, { keyFrame: i % fps === 0 });
      frame.close();
      if (onProgress && i % 8 === 0) onProgress(i / frameCount);
    }
    await enc.flush(); enc.close();
    if (err) throw err;
    if (!samples.length || !avcC) throw new Error("No frames encoded.");
    return Mp4Mux.mux({ width: ow, height: oh, timescale: 1e6, avcC, samples });
  }

  return { supported, framesToMp4 };
});
