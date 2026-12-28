// Scoring for YouTube battles. Tono can't hear the video, so it doesn't know the song's melody:
// this measures how well you control your voice, not whether you sang the right notes.
// The song is cut into 15-second rounds (by video time), so both phones score the same bits.
export const ROUND = 15;
const FULL_SING = 5; // seconds of singing in a full round that earn all the "how much you sang" points
const MIN_SING = 1; // less than this counts as not singing

const median = (a) => {
  const s = [...a].sort((x, y) => x - y),
    h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
const ramp = (x, bad, good) =>
  Math.max(0, Math.min(1, (x - bad) / (good - bad)));

// frames: [{ t: video seconds, m: MIDI pitch, NaN when silent }] in time order
// -> held notes [{ mid, wobble (cents), dur }]
export function heldNotes(frames) {
  const notes = [];
  let run = [];
  const close = () => {
    const dur = run.length > 1 ? run[run.length - 1].t - run[0].t : 0;
    if (dur >= 0.15) {
      // average over about a fifth of a second, so natural vibrato isn't counted as wobble
      const sm = run.map((p) => {
        const near = run.filter((q) => Math.abs(q.t - p.t) <= 0.1);
        return near.reduce((a, q) => a + q.m, 0) / near.length;
      });
      const mid = median(sm);
      const wobble =
        (100 * sm.reduce((a, v) => a + Math.abs(v - mid), 0)) / sm.length;
      notes.push({ mid, wobble, dur });
    }
    run = [];
  };
  frames.forEach((f) => {
    if (f.m !== f.m) return;
    if (run.length) {
      const last = run[run.length - 1];
      const here = median(run.slice(-7).map((p) => p.m));
      if (f.t - last.t > 0.15 || Math.abs(f.m - here) > 0.7) close();
    }
    run.push(f);
  });
  close();
  return notes;
}

// how far the song sits from standard tuning, in semitones (-0.5 to 0.5), judged from your
// own notes, so a video that's slightly sharp or flat doesn't cost you points
export function tuningOf(notes) {
  let x = 0,
    y = 0;
  notes.forEach((n) => {
    const a = 2 * Math.PI * n.mid;
    x += n.dur * Math.cos(a);
    y += n.dur * Math.sin(a);
  });
  return x || y ? Math.atan2(y, x) / (2 * Math.PI) : 0;
}

// 0-100 for one round. `len` is its length in seconds (the last one can be short),
// `tuning` comes from tuningOf() over everything sung so far.
export function scoreRound(frames, len = ROUND, tuning = 0) {
  let sang = 0;
  for (let i = 1; i < frames.length; i++) {
    const dt = frames[i].t - frames[i - 1].t;
    if (dt > 0 && dt < 0.2 && frames[i].m === frames[i].m) sang += dt;
  }
  if (sang < MIN_SING) return 0;
  const notes = heldNotes(frames);
  const held = notes.reduce((a, n) => a + n.dur, 0);
  if (!held) return 0;
  const avg = (f) => notes.reduce((a, n) => a + n.dur * f(n), 0) / held;
  // in tune: how close each held note sits to a real note
  const off = avg((n) => {
    const d = n.mid - tuning;
    return 100 * Math.abs(d - Math.round(d));
  });
  const tune = ramp(off, 28, 3);
  // steady: notes that hold still (talking slides around, so little of it is held)
  const steady =
    ramp(
      avg((n) => n.wobble),
      35,
      4,
    ) * ramp(held / sang, 0.2, 0.7);
  const amount = Math.min(1, sang / ((FULL_SING * len) / ROUND));
  // humming one or two notes isn't singing the song
  const per = {};
  notes.forEach((n) => {
    const k = Math.round(n.mid - tuning);
    per[k] = (per[k] || 0) + n.dur;
  });
  const different = Object.values(per).filter((s) => s >= 0.15).length;
  const variety = [0, 0.35, 0.6, 0.85][different] ?? 1;
  return Math.round(
    100 * variety * (0.4 + 0.6 * amount) * (0.55 * tune + 0.45 * steady),
  );
}

// rounds that count: both phones have a score and at least one of you sang
// (an instrumental break is nobody's round)
export function countedRounds(mine, theirs) {
  const a = {},
    b = {};
  Object.keys(mine).forEach((i) => {
    if (theirs[i] == null || (!mine[i] && !theirs[i])) return;
    a[i] = mine[i];
    b[i] = theirs[i];
  });
  return { mine: a, theirs: b };
}
