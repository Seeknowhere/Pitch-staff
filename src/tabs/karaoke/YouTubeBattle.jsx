// YouTube battle: both phones play the same karaoke video in YouTube's own player, and each
// phone scores its own singer in 15-second rounds (see lib/voiceScore.js).
// Tono never touches the video's sound. With "Battle remix" on, your voice is recorded and the
// part used in the remix is sent to the other singer.
// Stays on screen from the lobby to the results, so the video keeps its permission to play.
import { useEffect, useRef, useState } from "react";
import { BackLink, ClipOption, PlayerRow } from "./BattleLobby.jsx";
import { BattleResults } from "./BattleResults.jsx";
import { pickRemix } from "./battleHighlights.js";
import {
  playVoices,
  renderSolo,
  renderVoices,
  unpackClip,
} from "./voiceRemix.js";
import { VideoPicker } from "./YouTubeKaraoke.jsx";
import { useCandid } from "./useCandid.js";
import { detectPitch } from "../../lib/pitch.js";
import { SETTINGS, micGate, getMicStream } from "../../lib/settings.js";
import { midiInfo } from "../../lib/music.js";
import { loadYouTube } from "../../lib/youtube.js";
import { loadJSON } from "../../lib/storage.js";
import { makeTape } from "../../lib/voiceTape.js";
import { saveBattle } from "../../lib/battleAlbum.js";
import {
  ROUND,
  countedRounds,
  heldNotes,
  scoreRound,
  tuningOf,
} from "../../lib/voiceScore.js";

const PLAYING = 1,
  PAUSED = 2,
  ENDED = 0;
const START_GRACE = 2500; // ms a video may take to get going before it counts as stuck
const STUCK = 1200; // ms without moving, once it's playing
const LAST_ROUND = 5; // a leftover shorter than this (seconds) isn't a round
const VOICE_WAIT = 40000; // how long to wait for the friend's voice for the remix
const RESULT_WAIT = 6000; // how long to wait for the friend's last round

const mean = (o) => {
  const v = Object.values(o);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
};

export function YouTubeBattle({ ctl, active }) {
  const b = ctl.state;
  const peer = b.peer;
  const rival = (peer && peer.name) || b.lastName || "Your friend";
  const video = b.host ? ctl.myVideo() : peer ? peer.yt : null;
  // a guest keeps the video on screen if the host drops out for a moment
  const lastVideo = useRef(null);
  if (video) lastVideo.current = video;
  const shown = b.host ? video : lastVideo.current;
  const vid = shown ? shown.id : null;

  // ---- YouTube's player ----
  const box = useRef(null);
  const yt = useRef(null);
  const [failed, setFailed] = useState("");
  const loadedVid = useRef(null);
  const now = () => {
    const p = yt.current;
    return p && p.getCurrentTime ? p.getCurrentTime() || 0 : 0;
  };
  const ytState = () =>
    yt.current && yt.current.getPlayerState ? yt.current.getPlayerState() : -1;
  const hush = () => {
    if (yt.current && yt.current.pauseVideo) yt.current.pauseVideo();
  };

  useEffect(() => {
    if (!vid) return;
    let dead = false;
    G.current.want = "idle";
    setFailed("");
    setWarm(null);
    if (yt.current && yt.current.cueVideoById) {
      loadedVid.current = vid;
      yt.current.cueVideoById(vid);
      return;
    }
    loadYouTube()
      .then((YT) => {
        if (dead || !box.current) return;
        loadedVid.current = vid;
        box.current.textContent = "";
        const el = document.createElement("div");
        box.current.appendChild(el);
        yt.current = new YT.Player(el, {
          videoId: vid,
          playerVars: { playsinline: 1, rel: 0 },
          events: {
            onError: (e) => {
              live.current.ctl.setVideoBad(loadedVid.current);
              setWarm(null);
              setFailed(
                e.data === 101 || e.data === 150
                  ? "This video's owner doesn't allow it to play outside YouTube. Try another one."
                  : "This video can't play here. Try another one.",
              );
            },
          },
        });
      })
      .catch(() => setFailed("YouTube couldn't load. Check your internet."));
    return () => {
      dead = true;
    };
  }, [vid]);
  // picking no video (host tapped "Change video") just parks the player
  useEffect(() => {
    if (!vid) hush();
  }, [vid]);

  // ---- your mic: always listened to, and recorded only when "Battle remix" is on ----
  const mic = useRef({});
  const [note, setNote] = useState(null);
  const [level, setLevel] = useState(0);
  const closeMic = () => {
    const m = mic.current;
    if (m.stream) m.stream.getTracks().forEach((t) => t.stop());
    if (m.ctx) m.ctx.close().catch(() => {});
    mic.current = {};
  };
  // must be called straight from a tap: that's what unlocks sound on phones
  const openMic = async () => {
    const m = mic.current;
    if (!m.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      m.ctx = new Ctx();
    }
    m.ctx.resume().catch(() => {});
    if (m.an) return true;
    try {
      const stream = await getMicStream();
      if (mic.current !== m) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }
      m.stream = stream;
      m.an = m.ctx.createAnalyser();
      m.an.fftSize = 2048;
      m.src = m.ctx.createMediaStreamSource(stream);
      m.src.connect(m.an);
      m.buf = new Float32Array(m.an.fftSize);
      m.tape = makeTape(m.ctx, m.src);
      // the delay this phone and these headphones add, same as solo YouTube karaoke
      const tr = stream.getAudioTracks()[0];
      const inLat =
        (tr && tr.getSettings && tr.getSettings().latency) ||
        m.ctx.baseLatency ||
        0.01;
      const outLat = m.ctx.outputLatency || m.ctx.baseLatency || 0.02;
      m.lat = Math.max(0.05, Math.min(0.5, inLat + outLat + 0.04));
      return true;
    } catch {
      return false;
    }
  };
  const listen = () => {
    const m = mic.current;
    if (!m.an) return { m: NaN, rms: 0 };
    m.an.getFloatTimeDomainData(m.buf);
    const d = detectPitch(m.buf, m.ctx.sampleRate, micGate());
    return {
      m: d.freq > 0 ? 69 + 12 * Math.log2(d.freq / SETTINGS.a4) : NaN,
      rms: d.rms || 0,
    };
  };
  // three beeps: if the mic hears them, it would hear the video too
  const headphonesLeak = async () => {
    const { ctx } = mic.current;
    if (!ctx) return false;
    const t0 = ctx.currentTime + 0.05,
      f = SETTINGS.a4 * 2;
    [0, 0.45, 0.9].forEach((d) => {
      const o = ctx.createOscillator(),
        g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + d);
      g.gain.exponentialRampToValueAtTime(0.3, t0 + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.35);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(t0 + d);
      o.stop(t0 + d + 0.4);
    });
    let hits = 0;
    for (let k = 0; k < 30; k++) {
      await new Promise((r) => setTimeout(r, 50));
      const { m } = listen();
      if (Math.abs(m - 81) < 0.5) hits++; // the beep is the A two above middle C's
    }
    return hits >= 3;
  };

  // ---- getting ready: mic, camera, and a moment of the video so it may start by itself ----
  // null | "check" | "heard" | "nomic" | "video"
  const [warm, setWarm] = useState(null);
  const warmVid = useRef(null);
  const [noScore, setNoScore] = useState(false);
  const candid = useCandid(
    (blob) => live.current.ctl.sendPhoto(blob),
    (blob) => live.current.ctl.sendFlip(blob),
  );
  const getReady = async () => {
    setWarm("check");
    const ok = await openMic();
    if (ctl.sharePhotos || ctl.shareClip) ctl.setCam(await candid.ask());
    setNoScore(!ok);
    if (!ok) return setWarm("nomic");
    if (await headphonesLeak()) return setWarm("heard");
    warmUp();
  };
  const warmUp = () => {
    warmVid.current = vid;
    setWarm("video");
  };
  // YouTube doesn't tell apps when an ad is showing, so the singer says when the song is on.
  // Until then this phone isn't ready, and the battle can't start.
  const [onAir, setOnAir] = useState(false);
  useEffect(() => {
    if (warm !== "video") return;
    const id = setInterval(
      () =>
        setOnAir(
          warmVid.current === loadedVid.current && ytState() === PLAYING,
        ),
      200,
    );
    return () => {
      clearInterval(id);
      setOnAir(false);
    };
  }, [warm]);
  const songIsOn = () => {
    hush();
    yt.current.seekTo(0, true);
    hush();
    setWarm(null);
    ctl.setVideoReady(warmVid.current);
  };
  const meReady = !!vid && ctl.readyVideo() === vid;
  const peerReady = !!(peer && peer.ready && vid && peer.vid === vid);

  // both singers are past their ads: the host's phone starts the 3-2-1 on both
  const allReady = b.host && !b.started && meReady && peerReady;
  useEffect(() => {
    if (allReady) live.current.ctl.start();
  }, [allReady]);

  // ---- the song: rounds, waiting for ads, staying together ----
  // want: what the video should be doing ("idle" | "wait" for the countdown | "play" | "pause")
  const G = useRef({
    want: "idle",
    frames: [],
    timers: [],
    scored: 0,
    last: 0,
    seen: 0,
  });
  const [mine, setMine] = useState({});
  const [pos, setPos] = useState(0);
  const [count, setCount] = useState(null);
  const [done, setDone] = useState(false);
  const [waited, setWaited] = useState(false);

  const clearTimers = () => {
    G.current.timers.forEach(clearTimeout);
    G.current.timers = [];
    setCount(null);
  };
  // count 3-2-1 to the shared moment, then play from `at`
  const playAt = (atLocal, at) => {
    const g = G.current;
    clearTimers();
    g.want = "wait";
    if (mic.current.tape) mic.current.tape.split();
    if (yt.current) {
      hush();
      yt.current.seekTo(at, true);
      hush();
    }
    if (mic.current.ctx) mic.current.ctx.resume().catch(() => {});
    const wait = atLocal - Date.now();
    const later = (fn, ms) => g.timers.push(setTimeout(fn, Math.max(0, ms)));
    [3, 2, 1].forEach((n) => {
      if (wait - n * 700 > -300) later(() => setCount(n), wait - n * 700);
    });
    later(() => {
      setCount(null);
      g.want = "play";
      g.stuck = false;
      g.moved = false;
      g.seen = at;
      g.last = at;
      g.lastMove = Date.now() + START_GRACE - STUCK;
      if (yt.current) {
        if (yt.current.setPlaybackRate) yt.current.setPlaybackRate(1);
        yt.current.playVideo();
      }
    }, wait);
  };
  const judge = (k, len) => {
    const g = G.current;
    const from = k * ROUND;
    const part = g.frames.filter((f) => f.t >= from && f.t < from + len);
    const score = scoreRound(part, len, tuningOf(heldNotes(g.frames)));
    setMine((m) => ({ ...m, [k]: score }));
    live.current.ctl.sendLine(k, score);
  };
  const finish = () => {
    const g = G.current;
    if (g.want === "idle") return;
    clearTimers();
    g.want = "idle";
    hush();
    candid.close();
    if (mic.current.tape) mic.current.tape.stop();
    const left = g.last - g.scored * ROUND;
    if (left >= LAST_ROUND) judge(g.scored++, Math.min(ROUND, left));
    setNote(null);
    setLevel(0);
    setDone(true);
    live.current.ctl.sendFinal({});
  };

  // useBattle drives this phone's video through here, for both singers
  ctl.setPlayer({
    prepare: () => Promise.resolve("ok"),
    setHpMode: () => {},
    start: (atLocal) => {
      Object.assign(G.current, { frames: [], scored: 0, last: 0 });
      setMine({});
      setPos(0);
      setDone(false);
      setWaited(false);
      candid.clear();
      const { ctl: c } = live.current;
      live.current.stopRemix();
      const { tape } = mic.current;
      if (tape && c.shareHL) tape.start();
      else if (tape) tape.clear();
      const want = { photos: c.sharePhotos, clip: c.shareClip };
      if (
        (want.photos || want.clip) &&
        c.state &&
        c.state.cam === "ok" &&
        yt.current
      )
        candid.open(yt.current.getDuration() || 180, want);
      playAt(atLocal, 0);
    },
    pause: () => {
      if (G.current.want === "idle") return;
      clearTimers();
      G.current.want = "pause";
      hush();
    },
    resume: (atLocal, at) => {
      const g = G.current;
      if (g.want === "idle") return;
      // the shared spot can be a little behind this phone: sing that bit again
      g.frames = g.frames.filter((f) => f.t < at);
      g.scored = Math.min(g.scored, Math.floor(at / ROUND));
      playAt(atLocal, at);
    },
    finish,
    // the friend's video is stuck and ours hasn't begun either (an ad on both phones):
    // don't pause it, so this ad can be skipped too
    stuckToo: () => {
      const g = G.current;
      if (g.want !== "play" || g.moved) return false;
      g.stuck = true;
      return true;
    },
  });
  // the newest props and functions, for timers and events set up earlier
  const live = useRef({});
  live.current = { ctl, finish, judge, candid, stopRemix };

  // listen and watch the video about 25 times a second
  useEffect(() => {
    if (!b.started) return;
    let shownAt = 0;
    const id = setInterval(() => {
      const g = G.current,
        L = live.current;
      if (g.want === "pause" || g.want === "wait") {
        // someone pressed play in YouTube's own controls while we're waiting
        if (ytState() === PLAYING) hush();
        return;
      }
      if (g.want !== "play") return;
      const t = now(),
        st = ytState(),
        clock = Date.now();
      if (st === ENDED && g.moved) return L.finish();
      if (g.moved && !g.stuck && Math.abs(t - g.seen) > 3) {
        // skipped ahead or back in YouTube's controls: put it back where the battle is
        yt.current.seekTo(g.last, true);
        g.lastMove = clock;
        return;
      }
      // (right after a jump the player can still report the old spot for a moment)
      const moving = st === PLAYING && t > g.seen + 0.01 && t - g.seen < 3;
      if (moving) {
        g.seen = t;
        g.last = Math.max(g.last, t);
        g.lastMove = clock;
        g.moved = true;
        if (mic.current.tape) mic.current.tape.mark(t);
        if (g.stuck) {
          g.stuck = false;
          // an ad right at the start: once both are past it, begin from the top
          return L.ctl.stallEnd(t < 8 ? 0 : t);
        }
      } else if (!g.stuck) {
        // paused with YouTube's own button: pause both
        if (st === PAUSED && g.moved) return L.ctl.pause(g.last);
        if (clock - g.lastMove > STUCK) {
          g.stuck = true;
          L.ctl.stall(g.last);
        }
      }
      if (g.stuck || st !== PLAYING || !g.moved) return;
      // YouTube only reports its position a few times a second: fill in between
      g.last = Math.max(
        g.last,
        g.seen + Math.min(0.5, (clock - g.lastMove) / 1000),
      );
      const h = listen();
      g.frames.push({ t: g.last, m: h.m });
      L.candid.tick(g.last, h.m === h.m);
      while (g.last >= (g.scored + 1) * ROUND) L.judge(g.scored++, ROUND);
      if (clock - shownAt > 120) {
        shownAt = clock;
        setPos(g.last);
        setLevel(Math.min(1, h.rms * 9));
        setNote(h.m === h.m ? midiInfo(Math.round(h.m)).label : null);
      }
    }, 40);
    return () => clearInterval(id);
  }, [b.started]);

  // YouTube doesn't allow playing out of sight: leaving this screen pauses both
  useEffect(() => {
    const away = () => {
      const g = G.current;
      live.current.stopRemix();
      if (g.want === "play" || g.want === "wait")
        live.current.ctl.pause(g.last || 0);
    };
    if (!active) {
      away();
      hush();
    }
    const vis = () => document.hidden && away();
    document.addEventListener("visibilitychange", vis);
    return () => document.removeEventListener("visibilitychange", vis);
  }, [active]);

  // back in the lobby: stop everything from the last song
  useEffect(() => {
    if (b.started) return;
    live.current.stopRemix();
    if (mic.current.tape) mic.current.tape.clear();
    clearTimers();
    G.current.want = "idle";
    hush();
    candid.close();
    candid.clear();
    setDone(false);
  }, [b.started]);

  // the friend's last round may still be on its way
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setWaited(true), RESULT_WAIT);
    return () => clearTimeout(id);
  }, [done]);

  useEffect(
    () => () => {
      clearTimers();
      live.current.stopRemix();
      closeMic();
      if (yt.current && yt.current.destroy) yt.current.destroy();
      yt.current = null;
    },
    [],
  );

  // the "ends by itself in" countdown
  const [clock, setClock] = useState(0);
  useEffect(() => {
    if (!b.stopReq) return;
    setClock(Date.now());
    const id = setInterval(() => setClock(Date.now()), 500);
    return () => clearInterval(id);
  }, [b.stopReq]);

  const c = countedRounds(mine, b.lines);
  const you = mean(c.mine),
    opp = mean(c.theirs);
  let won = 0,
    lost = 0;
  Object.keys(c.mine).forEach((i) => {
    if (c.mine[i] > c.theirs[i]) won++;
    else if (c.mine[i] < c.theirs[i]) lost++;
  });
  const push =
    you == null ? 50 : Math.max(8, Math.min(92, 50 + (you - opp) * 1.5));
  const results = b.started && done && (b.peerFinal || waited || !peer);
  const onStage = b.started && !done;
  const stall = b.stall || {};

  // ---- battle remix: up to two minutes of the song, each round sung by whoever won it ----
  const bothDone = !!(b.started && done && b.peerFinal);
  const endAt = G.current.last;
  const rounds = [];
  Object.keys(c.mine).forEach((k) => {
    rounds[k] = {
      start: k * ROUND,
      end: (+k + 1) * ROUND,
      text: "Round " + (+k + 1),
    };
  });
  const remix = bothDone ? pickRemix(c.mine, c.theirs, rounds) : null;
  const [voiceWaitOver, setVoiceWaitOver] = useState(false);
  const sentRound = useRef(-1);
  const myVoice = (rx) =>
    mic.current.tape
      ? mic.current.tape.voice(
          rx.t0,
          rx.t1,
          mic.current.lat + loadJSON("tono.yt.timing.v1", 0),
        )
      : null;
  const theirClip = b.theirClips ? b.theirClips.remix : null;
  const reel = useRef({}); // the newest numbers, for the timers below
  reel.current = { remix, myVoice, shareHL: ctl.shareHL, round: b.round };
  useEffect(() => {
    if (!bothDone) {
      setVoiceWaitOver(false);
      return;
    }
    // a moment for the last round's score to arrive, so both phones pick the same stretch
    const t1 = setTimeout(() => {
      const R = reel.current;
      if (sentRound.current === R.round || !R.remix || !R.shareHL) return;
      sentRound.current = R.round;
      const v = R.myVoice(R.remix);
      if (v) live.current.ctl.sendClip("remix", v.sr, v.data);
    }, 1500);
    const t2 = setTimeout(() => setVoiceWaitOver(true), VOICE_WAIT);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [bothDone, b.round]);
  const remixWaiting = !!(
    remix &&
    peer &&
    peer.hl &&
    !theirClip &&
    !voiceWaitOver
  );
  // both voices, cut to where the song really ended; null if there's no voice at all
  const makeRemix = () => {
    if (!remix) return null;
    const mineV = ctl.shareHL ? myVoice(remix) : null,
      theirsV = unpackClip(theirClip);
    if (!mineV && !theirsV) return null;
    const t1 = Math.min(remix.t1, Math.max(endAt, remix.t0 + 1));
    return {
      t0: remix.t0,
      t1,
      dur: t1 - remix.t0,
      mine: mineV,
      theirs: theirsV,
      segs: remix.segs
        .filter((s) => s.from < t1)
        .map((s) => ({
          text: s.text,
          who: s.who,
          from: s.from - remix.t0,
          to: Math.min(s.to, t1) - remix.t0,
        })),
    };
  };
  const mixOpts = () => {
    const m = loadJSON("pitchstaff.karaout.v1", { v: 1, m: 0.75, verb: true });
    return { vol: m.v, verb: m.verb, music: m.m };
  };
  const [hlNow, setHlNow] = useState(null);
  const playing = useRef(null); // { stop() } while the remix plays
  function stopRemix() {
    const p = playing.current;
    if (!p) return;
    playing.current = null;
    p.stop();
    hush();
    if (yt.current && yt.current.setVolume) yt.current.setVolume(100);
    setHlNow(null);
  }
  // the video plays the music in YouTube's own player and the voices follow it: they start,
  // pause and jump with it, and get back in line if it stutters
  const playRemix = () => {
    const r = makeRemix(),
      { ctx } = mic.current;
    if (!r || !ctx || !yt.current) return;
    stopRemix();
    ctx.resume().catch(() => {});
    const opts = mixOpts();
    let quiet = null, // stops the voices that are playing now
      at = 0,
      skip = 0,
      seen = -1;
    const hold = () => {
      if (quiet) quiet();
      quiet = null;
    };
    const id = setInterval(() => {
      const v = now(),
        st = ytState();
      if (st !== PLAYING) {
        hold();
        if (st === ENDED && seen >= 0) stopRemix();
        return;
      }
      if (v === seen) return;
      const first = seen < 0;
      // still showing the old spot, or an ad with its own clock
      if (first && (v < r.t0 - 0.5 || v > r.t0 + 5)) return;
      seen = v;
      if (v >= r.t1) return stopRemix();
      const want = v - r.t0,
        have = skip + ctx.currentTime - at;
      if (want < 0) return;
      if (!quiet || Math.abs(have - want) > 0.15) {
        hold();
        at = ctx.currentTime + 0.02;
        skip = want + 0.02;
        quiet = playVoices(ctx, r, { ...opts, at, skip });
      }
      const sg = r.segs.find((s) => want >= s.from && want < s.to);
      if (sg) {
        const who = !r.mine
          ? rival
          : !r.theirs
            ? "You"
            : sg.who > 0
              ? "You"
              : sg.who < 0
                ? rival
                : "Both of you";
        setHlNow("🎤 " + who + " · " + sg.text);
      }
    }, 40);
    playing.current = {
      stop: () => {
        clearInterval(id);
        hold();
      },
    };
    setHlNow("Starting the video…");
    if (yt.current.setVolume)
      yt.current.setVolume(Math.round(Math.min(1, opts.music) * 100));
    yt.current.seekTo(r.t0, true);
    yt.current.playVideo();
  };
  const hearing = hlNow != null;
  const stageRef = useRef(null);
  useEffect(() => {
    if (hearing && stageRef.current)
      stageRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [hearing]);

  // ---- battle album: saved only when both singers tapped "Save to album" ----
  const [albumState, setAlbumState] = useState(null); // null | "saving" | "saved" | "failed"
  const savedRound = useRef(-1);
  const keepBoth = !!(b.keep && b.keep.me && b.keep.peer);
  useEffect(() => setAlbumState(null), [b.round, b.started]);
  useEffect(() => {
    if (!keepBoth || remixWaiting || !bothDone) return;
    if (savedRound.current === b.round) return;
    savedRound.current = b.round;
    setAlbumState("saving");
    (async () => {
      try {
        const r = makeRemix();
        const blob = r && (await renderVoices(r, mixOpts()).catch(() => null));
        const perfect = (o) => Object.values(o).filter((x) => x >= 90).length;
        await saveBattle({
          id: Date.now() + "-" + Math.random().toString(36).slice(2, 6),
          at: Date.now(),
          kind: "youtube",
          myName: ctl.myName.trim() || "You",
          rival,
          song: shown ? shown.title : "",
          result: Math.sign(won - lost) || Math.sign(you - opp),
          you: won,
          opp: lost,
          myAvg: you,
          theirAvg: opp,
          myPerfect: perfect(c.mine),
          theirPerfect: perfect(c.theirs),
          myCombo: null,
          theirCombo: null,
          myPhotos: candid.files(),
          theirPhotos: ctl.theirPhotoBlobs(),
          myFlip: candid.clip,
          theirFlip: b.theirFlip || null,
          remix: blob || null,
          remixDur: blob ? r.dur : 0,
          remixSegs: blob
            ? r.segs.map(({ from, to, who }) => ({ from, to, who }))
            : [],
        });
        setAlbumState("saved");
      } catch {
        setAlbumState("failed");
      }
    })();
  }, [keepBoth, remixWaiting, bothDone]);

  return (
    <section
      className="flex flex-col gap-4"
      style={{ maxWidth: 640, width: "100%", margin: "0 auto" }}
    >
      {!b.started && (
        <>
          <BackLink onClick={ctl.leave} label="Leave battle" />
          <div className="battle-lobby">
            <span className="label">Battle code</span>
            <span
              className="display font-bold mono"
              style={{ fontSize: 44, letterSpacing: "0.15em", lineHeight: 1 }}
            >
              {b.code}
            </span>
            {b.status === "error" ? (
              <p className="text-sm" style={{ color: "var(--bad)" }}>
                Couldn't connect. Check your internet and try again.
              </p>
            ) : b.status === "connecting" ? (
              <p className="text-sm muted">Connecting…</p>
            ) : !peer ? (
              <p className="text-sm muted">
                {b.lastName
                  ? b.lastName + " left. Waiting for them to come back…"
                  : "Share this code with a friend so they can join."}
              </p>
            ) : null}
            <div className="lobby-players">
              <PlayerRow
                you
                name={ctl.myName.trim() || "You"}
                host={b.host}
                ready={meReady}
                note=""
              />
              {peer && (
                <PlayerRow
                  name={peer.name}
                  host={peer.host}
                  ready={peerReady}
                  note={
                    vid && peer.bad === vid
                      ? "This video won't play on their phone"
                      : ""
                  }
                />
              )}
            </div>
          </div>
          <label className="battle-opt">
            <input
              type="checkbox"
              checked={ctl.sharePhotos}
              onChange={(e) => ctl.setSharePhotos(e.target.checked)}
            />
            <span className="flex flex-col">
              <span className="font-semibold">📸 Candid photos</span>
              <span className="text-xs muted">
                Tono snaps 3 surprise photos of you while you sing and shows
                them on the results. Only {peer ? peer.name : "your friend"}{" "}
                sees them, and they're only kept if you both save the battle.
                {ctl.sharePhotos &&
                  b.cam === "denied" &&
                  " The camera isn't allowed, so no photos of you this time."}
              </span>
            </span>
          </label>
          <ClipOption ctl={ctl} />
          <label className="battle-opt">
            <input
              type="checkbox"
              checked={ctl.shareHL}
              onChange={(e) => ctl.setShareHL(e.target.checked)}
            />
            <span className="flex flex-col">
              <span className="font-semibold">🎧 Battle remix</span>
              <span className="text-xs muted">
                Your voice is recorded so the results can replay part of the
                video with each round sung by whoever won it. Only{" "}
                {peer ? peer.name : "your friend"} hears it, and it's only kept
                if you both save the battle. You can also download just your own
                voice.
              </span>
            </span>
          </label>
          {!shown && (
            <div>
              <h3 className="display text-xl font-bold">
                {b.host ? "Pick the battle video" : "Waiting for a video"}
              </h3>
              <p className="text-sm muted">
                {b.host
                  ? "It shows up on your friend's phone too."
                  : (peer ? peer.name : "The host") +
                    " is picking a karaoke video. It'll show up here."}
              </p>
            </div>
          )}
          {!shown && b.host && (
            <VideoPicker
              onPick={(v) => ctl.setVideo({ id: v.id, title: v.title })}
            />
          )}
        </>
      )}

      {!b.started && shown && !failed && !meReady && warm === "video" && (
        <div className="battle-notice" aria-live="polite">
          <b>Now tap play on the video below</b>
          <span className="text-xs muted">
            If there's an ad, skip it or let it finish. When the song itself is
            playing, tap below.
          </span>
          <button
            className="btn btn-primary"
            style={{ justifyContent: "center", minHeight: 48 }}
            disabled={!onAir}
            onClick={songIsOn}
          >
            No more ads, the song is playing
          </button>
        </div>
      )}
      {/* always here, so the player isn't rebuilt between the lobby, the song and a rematch */}
      <div hidden={!shown || (results && !hearing)} ref={stageRef}>
        <div className="yt-frame">
          <div ref={box}></div>
        </div>
      </div>
      {results && hearing && (
        <div className="battle-notice" aria-live="polite">
          <b>{hlNow}</b>
          <span className="text-xs muted">
            If there's an ad, skip it. The voices start with the song.
          </span>
          <button className="btn" onClick={stopRemix}>
            ■ Stop
          </button>
        </div>
      )}
      {shown && !results && (
        <h2
          className="display font-bold"
          style={{ fontSize: 18, margin: 0, overflowWrap: "anywhere" }}
        >
          {shown.title}
        </h2>
      )}
      {failed && !results && (
        <p className="text-sm" style={{ color: "var(--warn)", margin: 0 }}>
          {failed}
        </p>
      )}

      {!b.started && shown && (
        <div className="flex flex-col gap-3">
          {b.host && (
            <button
              className="btn"
              style={{ alignSelf: "flex-start" }}
              onClick={() => ctl.setVideo(null)}
            >
              Change video
            </button>
          )}
          {meReady ? (
            <p className="text-sm" style={{ color: "var(--good)", margin: 0 }}>
              ✓ You're ready
            </p>
          ) : failed || warm === "video" ? null : warm === "heard" ||
            warm === "nomic" ? (
            <>
              <p
                className="text-sm"
                style={{ color: "var(--warn)", margin: 0 }}
              >
                {warm === "heard"
                  ? "Your mic can hear the sound, so the video would count as your singing. Put headphones on and try again."
                  : "The microphone isn't available, so you can sing but every round would score 0."}
              </p>
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-primary" onClick={getReady}>
                  Try again
                </button>
                <button className="btn" onClick={warmUp}>
                  Carry on anyway
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                className="btn btn-primary"
                style={{ justifyContent: "center", minHeight: 48 }}
                disabled={warm === "check"}
                onClick={getReady}
              >
                {warm === "check"
                  ? "Listening…"
                  : "I'm ready (headphone check)"}
              </button>
              <p className="text-xs muted" style={{ margin: 0 }}>
                Wear headphones so the mic only hears you, not the video.
              </p>
            </>
          )}
          {meReady && (
            <p className="text-sm muted" style={{ textAlign: "center" }}>
              {!peer
                ? "Waiting for a friend to join…"
                : !peerReady
                  ? "Waiting for " +
                    peer.name +
                    " to get past their ads. The battle starts by itself."
                  : "Starting…"}
            </p>
          )}
          <p className="text-xs muted" style={{ margin: 0 }}>
            Every 15 seconds is a round, scored on how in tune and steady you
            are and how much you sing. Tono can't hear the video, so it can't
            tell if you sang the right notes.
          </p>
        </div>
      )}

      {onStage && (
        <>
          {count != null && (
            <div className="battle-notice" aria-live="assertive">
              <b className="display" style={{ fontSize: 40, lineHeight: 1 }}>
                {count}
              </b>
            </div>
          )}
          <div
            className="battle-bar"
            role="img"
            aria-label={`You ${you ?? 0}%, ${rival} ${opp ?? 0}%. Rounds won ${won} to ${lost}`}
          >
            <div className="battle-names">
              <span className="you">
                You <b>{you != null ? you + "%" : "—"}</b>
              </span>
              <span className="tally mono">
                {won} – {lost}
              </span>
              <span className="opp">
                <b>{opp != null ? opp + "%" : "—"}</b>{" "}
                {peer ? rival : rival + " left"}
              </span>
            </div>
            <div className="battle-track">
              <span className="battle-fill" style={{ width: push + "%" }} />
              <span className="battle-mid" />
            </div>
          </div>
          {b.stopReq ? (
            <div
              className="battle-notice"
              role="alertdialog"
              aria-live="assertive"
            >
              <b>
                {b.stopReq.by === "peer"
                  ? rival + " wants to end the battle"
                  : "Waiting for " + rival + " to confirm…"}
              </b>
              <span className="text-xs muted">
                Ends by itself in{" "}
                {Math.max(0, Math.ceil((b.stopReq.until - clock) / 1000))}s
              </span>
              {b.stopReq.by === "peer" && (
                <div className="flex gap-2">
                  <button
                    className="btn btn-primary"
                    onClick={() => ctl.answerStop(true)}
                  >
                    End battle
                  </button>
                  <button
                    className="btn"
                    onClick={() => ctl.answerStop(false, b.stopReq.pos)}
                  >
                    Keep singing
                  </button>
                </div>
              )}
            </div>
          ) : b.paused ? (
            <div className="battle-notice" aria-live="polite">
              <b>
                ⏸ {b.paused.by === "peer" ? rival + " paused" : "You paused"}
              </b>
              <button
                className="btn btn-primary"
                onClick={() => ctl.resume(b.paused.pos)}
              >
                Resume for both
              </button>
            </div>
          ) : stall.me ? (
            <div className="battle-notice" aria-live="polite">
              <b>Your video is loading or showing an ad</b>
              <span className="text-xs muted">
                Skip it if you can. {rival} waits, and you both start again
                together. If nothing plays, tap play on the video.
              </span>
            </div>
          ) : stall.peer ? (
            <div className="battle-notice" aria-live="polite">
              <b>Waiting for {rival}'s video…</b>
              <span className="text-xs muted">
                It's loading or showing an ad. You'll both start again together.
              </span>
            </div>
          ) : null}
          <div className="yt-voice">
            <div className="flex items-center gap-3">
              <div className="yt-note" aria-live="off">
                {note || "–"}
              </div>
              <div className="flex flex-col" style={{ flex: 1, minWidth: 0 }}>
                <span className="font-semibold">
                  Round {Math.floor(pos / ROUND) + 1}
                </span>
                <span className="text-xs muted">
                  {noScore
                    ? "No microphone, so you aren't being scored."
                    : "In tune, steady, and keep singing"}
                </span>
                <div className="yt-level">
                  <span style={{ width: level * 100 + "%" }}></span>
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                className="btn"
                disabled={!!(b.paused || b.stopReq)}
                onClick={() => ctl.pause(G.current.last || 0)}
              >
                Pause
              </button>
              {pos < 30 && !b.paused && !b.stopReq && (
                <button className="btn" onClick={() => ctl.resume(0)}>
                  Start over together
                </button>
              )}
              <button
                className="btn btn-ghost"
                disabled={!!b.stopReq}
                onClick={() => ctl.requestStop(G.current.last || 0)}
              >
                End battle
              </button>
            </div>
          </div>
        </>
      )}

      {b.started && done && !results && (
        <div className="battle-notice" aria-live="polite">
          <b>Counting {rival}'s last round…</b>
        </div>
      )}
      {results && (
        <BattleResults
          unit="round"
          voicesOnly
          songTitle={shown ? shown.title : ""}
          myVoice={
            ctl.shareHL && mic.current.tape
              ? async () => {
                  const v = myVoice({ t0: 0, t1: Math.max(1, endAt) });
                  return v && renderSolo(v, mixOpts());
                }
              : null
          }
          highlights={
            remix && (ctl.shareHL || theirClip || remixWaiting)
              ? { items: [remix], waiting: remixWaiting }
              : null
          }
          hlNow={hlNow}
          onPlayHighlights={playRemix}
          onStopHighlights={stopRemix}
          keep={b.keep}
          albumState={albumState}
          onKeep={ctl.keepBattle}
          note="Scored on voice control (in tune, steady, how much you sang), not on the song's real notes."
          myName={ctl.myName.trim() || "You"}
          rivalName={rival}
          mine={c.mine}
          theirs={c.theirs}
          myPhotos={candid.photos}
          theirPhotos={b.theirPhotos || []}
          myFlip={candid.clip}
          theirFlip={b.theirFlip}
          again={b.again}
          rivalHere={!!peer}
          onRematch={ctl.rematch}
          onNewSong={ctl.newSong}
          onLeave={ctl.leave}
        />
      )}
    </section>
  );
}
