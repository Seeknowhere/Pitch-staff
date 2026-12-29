// Mini chat for a live battle. Full chat in the lobby, while paused and on the results;
// while you sing it's emoji only, so no keyboard covers the lyrics.
// Messages only live in useBattle's state: they're gone when you leave the battle.
import { useEffect, useRef, useState } from "react";
import { CHAT_MAX } from "./useBattle.js";

const EMOJI = ["🔥", "😂", "👏", "😱"];
const QUICK = ["Ready?", "One sec", "Rematch!"];
const PREVIEW_MS = 4000;
const TRAY_MS = 4000; // the emoji row closes by itself while you sing
const TAP_GAP = 300; // ms between emoji, so tapping fast can't slow down the scores

export function BattleChat({ ctl, active }) {
  const b = ctl.state;
  const chat = b.chat || [];
  const peer = b.peer;
  const rival = (peer && peer.name) || b.lastName || "Your friend";
  const singing = !!(b.started && !b.finished && !b.paused && !b.stopReq);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [seen, setSeen] = useState(0); // id of the newest message you've looked at
  const [preview, setPreview] = useState(null);
  const [floats, setFloats] = useState([]); // emoji on their way up
  const [lift, setLift] = useState(0); // height of the phone's keyboard
  const root = useRef(null),
    list = useRef(null),
    lastTap = useRef(0),
    handled = useRef(chat.length ? chat[chat.length - 1].id : 0);
  const newest = chat.length ? chat[chat.length - 1].id : 0;
  const reading = open && !singing && active;
  const unread = chat.filter((m) => !m.me && !m.emoji && m.id > seen).length;

  // the song starts, pauses or ends, or someone asks to end it: put the chat away, so it never
  // covers what you need to tap (what you were typing is kept)
  const asking = !!b.stopReq;
  useEffect(() => {
    setOpen(false);
    if (singing) setPreview(null);
  }, [singing, asking]);
  useEffect(() => {
    if (!open) return;
    const esc = (e) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);
  useEffect(() => {
    if (!reading) return;
    setSeen(newest);
    setPreview(null);
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [reading, newest, lift]);

  const [taps, setTaps] = useState(0); // each tap keeps the emoji row open a bit longer
  useEffect(() => {
    if (!open || !singing) return;
    const id = setTimeout(() => setOpen(false), TRAY_MS);
    return () => clearTimeout(id);
  }, [open, singing, taps]);

  // new messages: emoji float up, text shows for a moment beside the button
  useEffect(() => {
    const fresh = chat.filter((m) => m.id > handled.current);
    if (!fresh.length) return;
    handled.current = newest;
    if (!active) return;
    const emoji = fresh.filter((m) => m.emoji && !(reading && !m.me));
    if (emoji.length) {
      // never over YouTube's player: only rise as far as the video's bottom edge
      const from = root.current.getBoundingClientRect().top;
      const f = document.querySelector(".yt-frame");
      const box = f && f.offsetParent ? f.getBoundingClientRect() : null;
      const top = box && box.bottom > 0 && box.top < from ? box.bottom : 0;
      const rise = Math.min(260, from - top - 44);
      if (rise > 30)
        setFloats((x) =>
          [
            ...x,
            ...emoji.map((m) => ({
              id: m.id,
              text: m.text,
              me: m.me,
              rise,
              x: Math.round(Math.random() * 28),
            })),
          ].slice(-12),
        );
    }
    const text = fresh.filter((m) => !m.me && !m.emoji).pop();
    if (text && !reading && !singing) setPreview(text);
  }, [newest]);
  useEffect(() => {
    if (!preview) return;
    const id = setTimeout(() => setPreview(null), PREVIEW_MS);
    return () => clearTimeout(id);
  }, [preview]);

  // phones slide the keyboard over the page: keep the chat above it
  useEffect(() => {
    const vv = window.visualViewport;
    if (!open || !vv) return;
    const fit = () => {
      const h = window.innerHeight - vv.height - vv.offsetTop;
      setLift(h > 80 ? h : 0);
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
      setLift(0);
    };
  }, [open]);

  const say = (text) => {
    if (ctl.sendChat(text)) setDraft("");
  };
  const react = (e) => {
    if (Date.now() - lastTap.current < TAP_GAP) return;
    lastTap.current = Date.now();
    ctl.sendChat(e, true);
    setTaps((n) => n + 1);
  };
  const emojiRow = EMOJI.map((e) => (
    <button
      key={e}
      type="button"
      className="chat-emoji"
      disabled={!peer}
      onClick={() => react(e)}
      aria-label={"Send " + e}
    >
      {e}
    </button>
  ));

  return (
    <div
      ref={root}
      className={
        "battle-chat" +
        (singing && b.kind !== "youtube" ? " upright" : "") +
        (lift ? " typing" : "")
      }
      style={lift ? { bottom: lift + 8 } : undefined}
      hidden={!active}
    >
      {floats.map((f) => (
        <span
          key={f.id}
          className={"chat-float" + (f.me ? " me" : "")}
          style={{ "--rise": -f.rise + "px", right: 8 + f.x }}
          onAnimationEnd={() =>
            setFloats((x) => x.filter((y) => y.id !== f.id))
          }
          aria-hidden="true"
        >
          {f.text}
        </span>
      ))}

      {open && !singing && (
        <div
          className="chat-panel"
          role="dialog"
          aria-label={"Chat with " + rival}
        >
          <div className="chat-head">
            <b>{peer ? rival : "Battle chat"}</b>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setOpen(false)}
              aria-label="Close chat"
            >
              ✕
            </button>
          </div>
          <div className="chat-list" ref={list} role="log">
            {!chat.length && (
              <p className="text-xs muted" style={{ textAlign: "center" }}>
                Say hi! Messages disappear when you leave the battle.
              </p>
            )}
            {chat.map((m) => (
              <div
                key={m.id}
                className={
                  "chat-msg " + (m.me ? "me" : "them") + (m.emoji ? " big" : "")
                }
              >
                <span className="sr-only">{m.me ? "You: " : rival + ": "}</span>
                {m.text}
              </div>
            ))}
          </div>
          {!peer ? (
            <p className="text-xs muted chat-note">
              {b.lastName
                ? b.lastName + " isn't here right now."
                : "You can chat once your friend joins."}
            </p>
          ) : (
            !peer.chat && (
              <p className="text-xs muted chat-note">
                {rival} needs to refresh Tono to see your messages.
              </p>
            )
          )}
          <div className="chat-quick">
            {emojiRow}
            {QUICK.map((q) => (
              <button
                key={q}
                type="button"
                className="chat-chip"
                disabled={!peer}
                onClick={() => ctl.sendChat(q)}
              >
                {q}
              </button>
            ))}
          </div>
          <form
            className="chat-form"
            onSubmit={(e) => {
              e.preventDefault();
              say(draft);
            }}
          >
            <input
              value={draft}
              maxLength={CHAT_MAX}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Message"
              aria-label="Message"
              autoComplete="off"
              enterKeyHint="send"
            />
            <button
              className="btn btn-primary"
              disabled={!peer || !draft.trim()}
            >
              Send
            </button>
          </form>
        </div>
      )}

      {(singing || !open) && (
        <div className="chat-bar">
          {singing && open && <div className="chat-react">{emojiRow}</div>}
          {preview && (
            <button
              type="button"
              className="chat-preview"
              onClick={() => setOpen(true)}
              aria-live="polite"
            >
              <b>{rival}</b> {preview.text}
            </button>
          )}
          <button
            type="button"
            className="chat-fab"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={
              (singing ? "Send an emoji" : "Chat") +
              (unread ? ", " + unread + " new" : "")
            }
          >
            💬
            {unread > 0 && <span className="chat-dot" aria-hidden="true" />}
          </button>
        </div>
      )}
    </div>
  );
}
