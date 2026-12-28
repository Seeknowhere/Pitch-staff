// Candid photos for YouTube battles: 3 surprise snaps while you sing, sent only to the other
// singer. The camera is only on while the song plays.
import { useEffect, useRef, useState } from "react";

const WANT = {
  video: {
    facingMode: "user",
    width: { ideal: 1280 },
    height: { ideal: 960 },
  },
  audio: false,
};

export function useCandid(onPhoto) {
  const cam = useRef({ stream: null, video: null, at: [], job: 0 });
  const urls = useRef([]);
  const blobs = useRef([]); // the same photos, for saving to the album
  const [photos, setPhotos] = useState([]);

  const close = () => {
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
  // pick 3 moments spread over a song of `dur` seconds and turn the camera on
  const open = async (dur) => {
    close();
    const job = cam.current.job;
    const at = [];
    for (let k = 0; k < 40 && at.length < 3; k++) {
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
      await video.play().catch(() => {});
    } catch {
      // no camera: the battle carries on without photos
    }
  };
  // call often with the song's position; takes a photo when its moment comes
  const tick = (t) => {
    const { video: v, at } = cam.current;
    if (!v || !v.videoWidth || !at.length || t < at[0]) return;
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
      close();
      urls.current.forEach((u) => URL.revokeObjectURL(u));
    },
    [],
  );
  const files = () => blobs.current.slice();
  return { photos, files, ask, open, close, clear, tick };
}
