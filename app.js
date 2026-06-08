/* FOUNDRY-BUILT · Video Compressor — Foundry Tools (web surface).
   Native Canvas + MediaRecorder. Shrink a video by lowering resolution and bitrate, re-encoded
   to WebM in real time. Shows before/after size. Fully client-side. (MP4 out → WebCodecs/WASM.) */
(function () {
  "use strict";
  const { el, download, dropzone, bytes } = RW;
  const app = document.getElementById("app");
  let url = null, W = 0, H = 0, dur = 0, origSize = 0;

  function render() {
    if (!(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream)) { app.replaceChildren(el("p.rw-warn", null, "Needs MediaRecorder + captureStream. Try Chrome/Edge/Firefox.")); return; }
    const dz = el("div.rw-drop", null, "Drop a video, or click to choose.");
    dropzone(dz, load, { accept: "video/*" });
    app.replaceChildren(el("div.rw-card", null, dz, el("div", { id: "editor" })));
    document.getElementById("rw-year").textContent = new Date().getFullYear();
  }
  async function load(files) {
    if (url) URL.revokeObjectURL(url); url = URL.createObjectURL(files[0]); origSize = files[0].size;
    const v = document.createElement("video"); v.src = url; await new Promise(r => { v.onloadedmetadata = r; }); W = v.videoWidth; H = v.videoHeight; dur = v.duration;
    document.getElementById("editor").replaceChildren(
      el("video", { src: url, controls: "", style: { maxWidth: "100%", maxHeight: "280px", borderRadius: "8px", marginTop: ".8rem" } }),
      el("div.rw-row", { style: { marginTop: ".8rem" } },
        el("label.rw-label", { style: { margin: 0 } }, "Max width:"), sel("w", [["480", "480p"], ["640", "640"], ["854", "854"], ["1280", "720p"]], W > 854 ? "854" : "640"),
        el("label.rw-label", { style: { margin: 0 } }, "Bitrate:"), sel("br", [["500000", "0.5 Mbps"], ["1000000", "1 Mbps"], ["2000000", "2 Mbps"], ["4000000", "4 Mbps"]], "1000000"),
        el("label.rw-label", { style: { margin: 0 } }, "Format:"), fmtSel(),
        el("button.rw-btn", { onclick: run }, "Compress")),
      el("p.rw-note", { id: "status" }, `Source ${W}×${H}, ${dur.toFixed(1)}s, ${bytes(origSize)}. Runs in real time.`),
      el("div", { id: "out", style: { textAlign: "center", marginTop: "1rem" } }));
  }
  function sel(id, opts, val) { const s = el("select", { id }); opts.forEach(([v, t]) => s.append(el("option", { value: v, selected: v === val ? "" : null }, t))); return s; }
  function fmtSel() { const o = [["webm", "WebM"]]; if (FoundryVideo.supported()) o.push(["mp4", "MP4 (H.264, video-only)"]); return sel("fmt", o, "webm"); }
  async function run() {
    const maxW = +document.getElementById("w").value, ow = Math.min(W, maxW), oh = Math.round(ow * H / W);
    const br = +document.getElementById("br").value;
    if (document.getElementById("fmt").value === "mp4") return runMp4(ow, oh);
    const cv = document.createElement("canvas"); cv.width = ow; cv.height = oh; const ctx = cv.getContext("2d");
    const v = document.createElement("video"); v.src = url; await new Promise(r => { v.onloadeddata = r; });
    const stream = cv.captureStream(30);
    try { const vs = v.captureStream ? v.captureStream() : v.mozCaptureStream(); vs.getAudioTracks().forEach(t => stream.addTrack(t)); } catch {}
    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus") ? "video/webm;codecs=vp9,opus" : "video/webm";
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: br }); const chunks = [];
    rec.ondataavailable = e => chunks.push(e.data); const done = new Promise(r => rec.onstop = r);
    document.getElementById("status").textContent = "Compressing…";
    v.onended = () => rec.stop(); rec.start();
    const draw = () => { ctx.drawImage(v, 0, 0, ow, oh); if (!v.ended) requestAnimationFrame(draw); };
    await v.play(); draw(); await done;
    const blob = new Blob(chunks, { type: "video/webm" }), out = URL.createObjectURL(blob);
    const pct = Math.round((1 - blob.size / origSize) * 100);
    document.getElementById("status").innerHTML = `<span class="${pct >= 0 ? "rw-ok" : "rw-warn"}">${bytes(origSize)} → ${bytes(blob.size)} (${pct >= 0 ? "−" : "+"}${Math.abs(pct)}%) at ${ow}×${oh}.</span>`;
    document.getElementById("out").replaceChildren(el("video", { src: out, controls: "", style: { maxWidth: "100%", borderRadius: "8px" } }),
      el("div", { style: { marginTop: ".5rem" } }, el("button.rw-btn", { onclick: () => download(blob, "compressed.webm") }, "Download WebM")));
  }

  // MP4 path: seek-and-encode frames via WebCodecs → our Mp4Mux (video-only)
  async function runMp4(ow, oh) {
    const status = document.getElementById("status");
    const cv = document.createElement("canvas"); cv.width = ow - (ow % 2); cv.height = oh - (oh % 2); const ctx = cv.getContext("2d");
    const v = document.createElement("video"); v.src = url; v.muted = true; await new Promise(r => { v.onloadeddata = r; });
    const fps = 30, frames = Math.max(1, Math.floor(v.duration * fps));
    status.textContent = "Encoding H.264…";
    try {
      const mp4 = await FoundryVideo.framesToMp4(cv, fps, frames,
        async i => { await new Promise(r => { v.onseeked = r; v.currentTime = i / fps; }); ctx.drawImage(v, 0, 0, cv.width, cv.height); },
        p => status.textContent = `Encoding… ${Math.round(p * 100)}%`);
      const blob = new Blob([mp4], { type: "video/mp4" }), out = URL.createObjectURL(blob);
      const pct = Math.round((1 - blob.size / origSize) * 100);
      status.innerHTML = `<span class="${pct >= 0 ? "rw-ok" : "rw-warn"}">${bytes(origSize)} → ${bytes(blob.size)} (${pct >= 0 ? "−" : "+"}${Math.abs(pct)}%) MP4 ${cv.width}×${cv.height} (video-only).</span>`;
      document.getElementById("out").replaceChildren(el("video", { src: out, controls: "", style: { maxWidth: "100%", borderRadius: "8px" } }),
        el("div", { style: { marginTop: ".5rem" } }, el("button.rw-btn", { onclick: () => download(blob, "compressed.mp4") }, "Download MP4"), el("span.rw-note", { style: { marginLeft: ".6rem" } }, "MP4 is video-only — pick WebM to keep audio.")));
    } catch (e) { status.innerHTML = `<span class="rw-err">${e.message}</span>`; }
  }
  render();
})();
