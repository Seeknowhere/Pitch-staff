// A battle video clip, looping like a GIF in a polaroid frame. Tap it to see it bigger.
import { useEffect, useRef, useState } from "react";
import { unpackClip } from "../../lib/flipbook.js";

export function Flip({ blob, name, className = "" }) {
  const small = useRef(null),
    large = useRef(null);
  const [size, setSize] = useState(null); // { w, h } once it's ready, "bad" if it can't be read
  const [big, setBig] = useState(false);
  useEffect(() => {
    let dead = false,
      timer = 0,
      pics = [];
    (async () => {
      const c = await unpackClip(blob);
      if (!c) throw new Error("not a clip");
      const got = await Promise.all(c.frames.map((f) => createImageBitmap(f)));
      if (dead) return got.forEach((p) => p.close());
      pics = got;
      setSize({ w: pics[0].width, h: pics[0].height });
      let i = 0;
      const show = () => {
        if (document.hidden && i) return;
        [small.current, large.current].forEach((el) => {
          if (el) el.getContext("2d").drawImage(pics[i % pics.length], 0, 0);
        });
        i++;
      };
      show();
      timer = setInterval(show, 1000 / c.fps);
    })().catch(() => !dead && setSize("bad"));
    return () => {
      dead = true;
      clearInterval(timer);
      pics.forEach((p) => p.close());
    };
  }, [blob]);
  if (size === "bad") return null;
  const dims = size ? { width: size.w, height: size.h } : {};
  return (
    <>
      <button
        className={"fig framed " + className}
        onClick={() => setBig(true)}
        aria-label={name + " singing, 3-second clip. Show it bigger"}
      >
        <canvas ref={small} {...dims}></canvas>
        <span className="flip-tag" aria-hidden="true">
          🎬 {name}
        </span>
      </button>
      {big && (
        <button
          className="candid-big"
          onClick={() => setBig(false)}
          aria-label="Close clip"
        >
          <canvas ref={large} {...dims}></canvas>
        </button>
      )}
    </>
  );
}
