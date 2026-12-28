// Candid photos and the video clip for YouTube battles: surprise snaps while you sing, sent
// only to the other singer. The camera is only on while the song plays.
import { useEffect, useRef, useState } from "react";
import { clipMoment, clipNow, filmClip } from "../../lib/flipbook.js";

const WANT = {
  video: {
    facingMode: "user",
    width: { ideal: 1280 },
    height: { ideal: 960 },
  },
  audio: false,
};

export function useCandid(onPhoto, onClip) {
  const cam = useRef({ stream: null, video: null, at: [], job: 0 });
  const urls = useRef([]);
  const blobs = useRef([]); // the same photos, for saving to the album
  const [photos, setPhotos] = useState([]);
  const [clip, setClip] = useState(null); // the clip as one file, see lib/flipbook.js
  const film = useRef({ at: null, stop: null, job: 0 });

  const close = () => {
    film.current.at = null;
    if (film.current.stop) film.current.stop();
    film.current.stop = null;
    const c = cam.current;
    if (c.stream) c.stream.getTracks().forEach((t) => t.stop());
    if (c.video) c.video.srcObject = null;
    cam.current = { stream: null, video: null, at: [], job: c.job + 1 };
  };
  const clear = () => {
    urls.current.forEach((u) => URL.revokeObjectURL(u));
    urls.current = [];
    blobs.current = [];
    setPhotos([]);
    film.current.job++; // a clip that's still being put together is from the last song
    setClip(null);
  };
  // ask for permission before the song, so the prompt never interrupts it
  const ask = async () => {
    try {
      const st = await navigator.mediaDevices.getUserMedia(WANT);
      st.getTracks().forEach((t) => t.stop());
      return "ok";
    } catch {
      return "denied";
    }
  };
  // pick the moments in a song of `dur` seconds (3 photos and/or a clip) and turn the camera on
  const open = async (dur, want) => {
    close();
    const job = cam.current.job;
    const at = [];
    for (let k = 0; want.photos && k < 40 && at.length < 3; k++) {
      const t = dur * (0.12 + Math.random() * 0.8);
      if (at.every((x) => Math.abs(x - t) > Math.min(12, dur / 6))) at.push(t);
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia(WANT);
      if (cam.current.job !== job) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      cam.current = { stream, video, at: at.sort((a, b) => a - b), job };
      film.current.at = want.clip ? clipMoment(dur, at) : null;
      await video.play().catch(() => {});
    } catch {
      // no camera: the battle carries on without photos
    }
  };
  // call often with the song's position; takes a photo or films when the moment comes
  const tick = (t, singing) => {
    const { video: v, at } = cam.current;
    if (!v || !v.videoWidth) return;
    const F = film.current;
    if (F.at != null && clipNow(t, F.at, singing)) {
      F.at = null;
      const job = F.job;
      F.stop = filmClip(v, (blob) => {
        if (!blob || F.job !== job) return;
        setClip(blob);
        onClip(blob);
      });
    }
    if (!at.length || t < at[0]) return;
    at.shift();
    const w = Math.min(720, v.videoWidth),
      h = Math.round((w * v.videoHeight) / v.videoWidth);
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const g = cv.getContext("2d");
    // mirrored, like a selfie camera shows you
    g.translate(w, 0);
    g.scale(-1, 1);
    g.drawImage(v, 0, 0, w, h);
    cv.toBlob(
      (blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        urls.current.push(url);
        blobs.current.push(blob);
        setPhotos((p) => [...p, url]);
        onPhoto(blob);
      },
      "image/jpeg",
      0.72,
    );
  };
  useEffect(
    () => () => {
      film.current.job++;
      close();
      urls.current.forEach((u) => URL.revokeObjectURL(u));
    },
    [],
  );
  const files = () => blobs.current.slice();
  return { photos, clip, files, ask, open, close, clear, tick };
}
