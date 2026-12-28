// The photos on the battle results: the best cutout of each singer stands on the result card,
// and the rest are a sticker collage below it (around the screen when there's room).
import { useEffect, useRef, useState } from "react";
import { cutOut } from "../../lib/cutout.js";
import { Flip } from "./Flip.jsx";

const GOLD = "#e2b65c",
  BLUE = "#7fb2ff";
const RANK = { good: 2, ok: 1, bad: 0 };

// cuts out each photo, one at a time -> [{ url, me, cut: { url, w, h, grade, score } | null, done }]
export function useCutouts(mine, theirs) {
  const [cuts, setCuts] = useState({}); // photo url -> result
  const S = useRef({ made: [], started: new Set(), chain: null, alive: true });
  const list = [
    ...mine.map((url) => ({ url, me: true })),
    ...theirs.map((url) => ({ url, me: false })),
  ];
  const key = list.map((p) => p.url).join("|");
  useEffect(() => {
    const s = S.current;
    s.alive = true;
    list.forEach((p) => {
      if (s.started.has(p.url)) return;
      s.started.add(p.url);
      s.chain = (s.chain || Promise.resolve()).then(async () => {
        if (!s.alive) return;
        // a breath between photos, so buttons keep working on slower phones
        await new Promise((r) => setTimeout(r, 60));
        let r = { grade: "bad", score: 0 };
        try {
          const blob = await (await fetch(p.url)).blob();
          const c = await cutOut(blob, p.me ? GOLD : BLUE);
          if (!s.alive) return;
          if (c.blob) {
            r = { ...c, url: URL.createObjectURL(c.blob) };
            s.made.push(r.url);
          }
        } catch {
          // this phone can't do it: the photo is shown in a frame
        }
        if (s.alive) setCuts((x) => ({ ...x, [p.url]: r }));
      });
    });
  }, [key]);
  useEffect(() => {
    const s = S.current;
    return () => {
      s.alive = false;
      s.started = new Set();
      s.made.forEach((u) => URL.revokeObjectURL(u));
      s.made = [];
    };
  }, []);
  return list.map((p) => {
    const c = cuts[p.url];
    return {
      ...p,
      done: !!c,
      cut: c && c.url ? c : null,
      score: c ? c.score : 0,
    };
  });
}

// the photo for the result card: the cleanest cutout, or the first photo
export function pickStar(photos, me) {
  const own = photos.filter((p) => p.me === me);
  if (!own.length) return null;
  // whole-head cutouts first; anything else is framed, so go by how much of a person is in it
  const rank = (p) =>
    p.cut && !p.cut.cropped ? RANK[p.cut.grade] * 10 + p.score : p.score;
  return own.reduce((a, b) => (rank(b) > rank(a) ? b : a));
}

// one photo: a cutout, or framed if there isn't one. Tap to switch between the two.
function Figure({ p, name, className = "", startPlain = false }) {
  const [plain, setPlain] = useState(startPlain);
  const cut = p.cut && !plain;
  return (
    <button
      className={
        "fig " +
        (cut ? "cut " : "framed ") +
        (p.me ? "me " : "them ") +
        className
      }
      disabled={!p.cut}
      onClick={() => setPlain((v) => !v)}
      aria-label={
        name + " singing. " + (cut ? "Show the whole photo" : "Show the cutout")
      }
    >
      <img src={cut ? p.cut.url : p.url} alt="" />
    </button>
  );
}

// a big cutout with the top of the head missing looks odd, so that one starts framed
const Star = ({ p, name }) => (
  <Figure
    key={p.url + (p.cut ? "-cut" : "")}
    p={p}
    name={name}
    startPlain={!!(p.cut && p.cut.cropped)}
  />
);

// the two singers side by side, the winner bigger and in front
export function StarStage({ me, them, result, myName, rivalName }) {
  if (!me && !them) return null;
  const cls = (side) =>
    !me || !them
      ? "solo"
      : result === 0
        ? "even"
        : result === side
          ? "won"
          : "lost";
  return (
    <div className="stars">
      {me && (
        <div className={"star left " + cls(1)}>
          <Star p={me} name={myName} />
        </div>
      )}
      {them && (
        <div className={"star right " + cls(-1)}>
          <Star p={them} name={rivalName} />
        </div>
      )}
    </div>
  );
}

export function PhotoCollage({ photos, flips = [], busy, myName, rivalName }) {
  if (!photos.length && !flips.length && !busy) return null;
  // take turns, so both singers are mixed in and each side of a wide screen gets both
  const mine = photos.filter((p) => p.me),
    theirs = photos.filter((p) => !p.me),
    mixed = [];
  for (let i = 0; i < Math.max(mine.length, theirs.length); i++) {
    if (mine[i]) mixed.push(mine[i]);
    if (theirs[i]) mixed.push(theirs[i]);
  }
  return (
    <div className="flex flex-col gap-2">
      <span className="label collage-title">
        📸 Caught singing{busy ? " · cutting out your photos…" : ""}
      </span>
      <div className={"collage" + (flips.length ? " with-flips" : "")}>
        {mixed.map((p, i) => (
          <Figure
            key={p.url}
            p={p}
            name={p.me ? myName : rivalName}
            className={"spot" + i}
          />
        ))}
        {flips.map((f) => (
          <Flip
            key={f.me ? "me" : "them"}
            blob={f.blob}
            name={f.me ? myName : rivalName}
            className={"flip " + (f.me ? "flip-l" : "flip-r")}
          />
        ))}
      </div>
    </div>
  );
}
