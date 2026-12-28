// The battle video clip: about 3 silent seconds, kept as a quick series of small pictures
// instead of a video file, so it plays on every phone whatever made it.
export const CLIP_MS = 3000;
const FPS = 10,
  WIDTH = 320,
  MIN = 5, // fewer pictures than this isn't a clip
  MAX = 60,
  MAGIC = 0x31424654; // "TFB1"

// one file: magic, pictures per second, how many, each one's size, then the pictures
async function pack(frames, fps) {
  const head = new Uint32Array([
    MAGIC,
    fps,
    frames.length,
    ...frames.map((f) => f.size),
  ]);
  return new Blob([head, ...frames], { type: "application/octet-stream" });
}

// -> { fps, frames: [Blob] }, or null if it isn't a clip (it may come from another phone)
export async function unpackClip(blob) {
  const buf = await blob.arrayBuffer();
  if (buf.byteLength < 16) return null;
  const v = new DataView(buf);
  const u = (i) => v.getUint32(i * 4, true);
  const fps = u(1),
    n = u(2);
  if (u(0) !== MAGIC || !n || n > MAX || !fps || fps > 30) return null;
  let at = (3 + n) * 4;
  if (at > buf.byteLength) return null;
  const frames = [];
  for (let i = 0; i < n; i++) {
    const size = u(3 + i);
    if (at + size > buf.byteLength) return null;
    frames.push(new Blob([buf.slice(at, at + size)], { type: "image/jpeg" }));
    at += size;
  }
  return { fps, frames };
}

const jpeg = (canvas) => {
  // toBlob waits for a quiet moment, which may not come while a song is being scored
  const bin = atob(canvas.toDataURL("image/jpeg", 0.6).split(",")[1]);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < b.length; i++) b[i] = bin.charCodeAt(i);
  return new Blob([b], { type: "image/jpeg" });
};
const rest = (ms) => new Promise((r) => setTimeout(r, ms));

// films from a playing camera <video>; done(blob) gets the clip, or null if it was too short.
// Returns stop(), which ends it early and keeps what there is.
export function filmClip(video, done) {
  let on = true;
  (async () => {
    const w = Math.min(WIDTH, video.videoWidth),
      h = Math.round((w * video.videoHeight) / video.videoWidth);
    // grab the pictures first, on time, and turn them into JPEGs afterwards
    const shots = [],
      t0 = performance.now();
    let t = 0;
    while (on && t < CLIP_MS && shots.length < MAX) {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d");
      // mirrored, like a selfie camera shows you
      g.translate(w, 0);
      g.scale(-1, 1);
      g.drawImage(video, 0, 0, w, h);
      shots.push(c);
      await rest(
        Math.max(0, 1000 / FPS - ((performance.now() - t0) % (1000 / FPS))),
      );
      t = performance.now() - t0;
    }
    if (shots.length < MIN) return done(null);
    const frames = [];
    for (const c of shots) {
      frames.push(jpeg(c));
      c.width = 0; // give the memory back straight away
      await rest(10);
    }
    // a busy phone catches fewer: play them slower, so it still lasts as long as it did
    const fps = Math.max(
      1,
      Math.min(FPS, Math.round((shots.length * 1000) / t)),
    );
    done(await pack(frames, fps));
  })().catch(() => done(null));
  return () => {
    on = false;
  };
}

// when in the song to film: away from its ends and, if there's room, from the photos
export function clipMoment(dur, photosAt) {
  let t = dur / 2;
  for (let k = 0; k < 40; k++) {
    t = dur * (0.15 + Math.random() * 0.6);
    if (photosAt.every((x) => Math.abs(x - t) > 5)) break;
  }
  return t;
}
// it waits for you to be singing, but not forever
export const clipNow = (t, at, singing) => t >= at && (singing || t > at + 12);
