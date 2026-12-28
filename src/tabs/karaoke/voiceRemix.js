// Voices from a battle as sound or files.
// The battle remix for YouTube battles: both singers' voices, each turned up for the rounds
// they won. No music: Tono never has the video's sound, so the video plays along instead.
import { encodeWav, makeImpulse, peakOf } from "../../lib/audio.js";

const FADE = 0.08;

// a voice clip that came from the other phone, as { sr, data }
export function unpackClip(clip) {
  if (!clip) return null;
  const data = new Float32Array(clip.pcm.length);
  for (let i = 0; i < data.length; i++) data[i] = clip.pcm[i] / 0x8000;
  return { sr: clip.sr, data };
}

// r: { mine, theirs, segs: [{ from, to, who }] (seconds into the remix), dur }
// starts at audio time `at`, `skip` seconds into the remix -> stop()
export function playVoices(ctx, r, { at, skip = 0, vol = 1, verb = true }) {
  const out = ctx.createDynamicsCompressor();
  out.connect(ctx.destination);
  const nodes = [];
  const voice = (clip, side) => {
    if (!clip) return;
    const vb = ctx.createBuffer(1, clip.data.length, clip.sr);
    vb.getChannelData(0).set(clip.data);
    if (skip >= vb.duration) return;
    const src = ctx.createBufferSource(),
      hp = ctx.createBiquadFilter(),
      g = ctx.createGain();
    src.buffer = vb;
    hp.type = "highpass";
    hp.frequency.value = 90;
    const level = Math.min(8, 0.5 / Math.max(1e-3, peakOf(vb))) * vol;
    const both = r.mine && r.theirs;
    // only one voice arrived: play it all the way through
    const gainFor = (sg) =>
      !both ? level : sg.who === 0 ? level * 0.75 : sg.who === side ? level : 0;
    let prev = 0;
    g.gain.setValueAtTime(0, at);
    r.segs.forEach((sg) => {
      if (sg.to <= skip) return;
      const t = at + Math.max(0, sg.from - skip);
      g.gain.setValueAtTime(prev, t);
      prev = gainFor(sg);
      g.gain.linearRampToValueAtTime(prev, t + FADE);
    });
    const end = at + r.dur - skip;
    if (end - 0.5 > at + FADE) {
      g.gain.setValueAtTime(prev, end - 0.4);
      g.gain.linearRampToValueAtTime(0, end);
    }
    src.connect(hp);
    hp.connect(g);
    g.connect(out);
    if (verb) {
      const conv = ctx.createConvolver(),
        wet = ctx.createGain();
      conv.buffer = makeImpulse(ctx);
      wet.gain.value = 0.22;
      g.connect(conv);
      conv.connect(wet);
      wet.connect(out);
    }
    src.start(at, skip);
    nodes.push(src);
  };
  voice(r.mine, 1);
  voice(r.theirs, -1);
  return () => {
    nodes.forEach((n) => {
      try {
        n.stop();
      } catch {
        // it had already finished
      }
    });
    out.disconnect();
  };
}

// one singer's whole recording ({ sr, data }) as a finished file, with no music
export function renderSolo(clip, opts) {
  const dur = clip.data.length / clip.sr;
  return renderVoices(
    { mine: clip, theirs: null, segs: [{ from: 0, to: dur, who: 1 }], dur },
    opts,
  );
}

// the remix as a finished file, for the battle album
export async function renderVoices(r, opts) {
  const sr = 22050;
  const off = new OfflineAudioContext(1, Math.ceil(r.dur * sr), sr);
  playVoices(off, r, { ...opts, at: 0 });
  return encodeWav(await off.startRendering());
}
