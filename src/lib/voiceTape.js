// Records your voice during a YouTube battle and remembers which part of the video each bit
// belongs to. The video can pause, stall or jump back, so the sound is kept on the audio
// clock, and every position YouTube reports says how that clock lines up with the video.
const BLOCK = 4096;

export function makeTape(ctx, micNode) {
  // half the usual rate is plenty for a voice, and keeps it quick to send
  const step = ctx.sampleRate >= 32000 ? 2 : 1,
    sr = ctx.sampleRate / step;
  let on = false,
    blocks = [], // { t: audio time it starts, pcm }
    spans = [], // { off: video time minus audio time, a, b: audio times it covers }
    cur = null,
    behind = 0,
    next = 0;
  const proc = ctx.createScriptProcessor(BLOCK, 1, 1);
  proc.onaudioprocess = (e) => {
    // blocks arrive back to back; go by the clock again if some were missed
    const len = BLOCK / ctx.sampleRate,
      heard = ctx.currentTime - len;
    if (heard < next || heard - next > 0.15) next = heard;
    const t = next;
    next += len;
    if (!on) return;
    const d = e.inputBuffer.getChannelData(0),
      pcm = new Int16Array(BLOCK / step);
    for (let i = 0; i < pcm.length; i++) {
      const v = step === 2 ? (d[2 * i] + d[2 * i + 1]) / 2 : d[i];
      pcm[i] = Math.max(-1, Math.min(1, v)) * 0x7fff;
    }
    blocks.push({ t, pcm });
  };
  micNode.connect(proc);
  proc.connect(ctx.destination); // it only runs when connected; it plays silence

  const split = () => {
    cur = null;
    behind = 0;
  };
  return {
    sr,
    start: () => {
      blocks = [];
      spans = [];
      split();
      on = true;
    },
    stop: () => {
      on = false;
      split();
    },
    clear: () => {
      on = false;
      blocks = [];
      spans = [];
      split();
    },
    split, // the video paused or jumped: line up afresh from the next position
    // the video just reported it's at `v` seconds
    mark: (v) => {
      if (!on) return;
      const c = ctx.currentTime,
        off = v - c;
      // reports can only be late, so the furthest-ahead one is the truest; if they stay
      // behind, the video hiccuped and it's a new stretch
      behind = cur && off < cur.off - 0.12 ? behind + 1 : 0;
      if (!cur || off > cur.off + 0.4 || behind >= 4) {
        if (cur) cur.b = Math.min(cur.b, c);
        cur = { off, a: c - 0.3, b: c + 0.4 };
        spans.push(cur);
        behind = 0;
      } else {
        cur.off = Math.max(cur.off, off);
        cur.b = c + 0.4;
      }
    },
    // your voice from video time t0 to t1, with the headphone and mic delay `lat` taken out
    // (bits sung again after a pause replace the first go) -> { sr, data } or null
    voice: (t0, t1, lat) => {
      const out = new Float32Array(Math.max(1, Math.round((t1 - t0) * sr)));
      let any = 0;
      spans.forEach((s) =>
        blocks.forEach((b) => {
          if (b.t + b.pcm.length / sr <= s.a || b.t >= s.b + lat) return;
          const at = Math.round((b.t + s.off - lat - t0) * sr);
          for (let i = Math.max(0, -at); i < b.pcm.length; i++) {
            if (at + i >= out.length) break;
            const c = b.t + i / sr - lat;
            if (c < s.a || c >= s.b) continue;
            out[at + i] = b.pcm[i] / 0x7fff;
            any++;
          }
        }),
      );
      return any < sr * 0.5 ? null : { sr, data: out };
    },
  };
}
