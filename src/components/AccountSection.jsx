// The Account part of Settings. Hidden until Google sign-in is switched on in Supabase.
import { useState } from "react";
import { useAccount } from "../lib/account.js";

const Privacy = () => (
  <a
    href="./privacy.html"
    target="_blank"
    rel="noopener"
    style={{ color: "var(--accent)" }}
  >
    Privacy policy
  </a>
);

export function AccountSection() {
  const a = useAccount();
  const [asking, setAsking] = useState(false);
  const [gone, setGone] = useState(false);
  if (!a.shown && !a.error) return null;
  return (
    <div className="flex flex-col gap-2">
      <span className="label">Account</span>
      {a.user ? (
        <>
          <p
            className="text-sm"
            style={{ margin: 0, overflowWrap: "anywhere" }}
          >
            Signed in as <b>{a.user.name || a.user.email}</b>
            {a.user.name && a.user.email && (
              <span className="muted"> ({a.user.email})</span>
            )}
          </p>
          <p className="text-xs muted">
            Saving your progress to your account is coming next. For now it's
            still kept on this device. <Privacy />
          </p>
          {asking ? (
            <div
              className="flex flex-col gap-2"
              role="alertdialog"
              aria-label="Delete your account?"
            >
              <p className="text-sm" style={{ margin: 0 }}>
                Delete your Tono account? This can't be undone. What's saved on
                this device stays.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  className="btn"
                  style={{ color: "var(--bad)" }}
                  disabled={a.busy}
                  onClick={async () => {
                    if (await a.remove()) setGone(true);
                    setAsking(false);
                  }}
                >
                  {a.busy ? "Deleting…" : "Yes, delete it"}
                </button>
                <button
                  className="btn"
                  disabled={a.busy}
                  onClick={() => setAsking(false)}
                >
                  Keep my account
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button className="btn" disabled={a.busy} onClick={a.signOut}>
                Sign out
              </button>
              <button
                className="btn btn-ghost"
                disabled={a.busy}
                onClick={() => {
                  setGone(false);
                  setAsking(true);
                }}
              >
                Delete my account
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          {gone && (
            <p className="text-sm" style={{ color: "var(--good)", margin: 0 }}>
              Your account was deleted.
            </p>
          )}
          {a.shown && (
            <button
              className="btn"
              style={{ alignSelf: "flex-start", minHeight: 44 }}
              disabled={a.busy}
              onClick={() => {
                setGone(false);
                a.signIn();
              }}
            >
              Sign in with Google
            </button>
          )}
          <p className="text-xs muted">
            Optional. Tono works the same without an account. <Privacy />
          </p>
        </>
      )}
      {a.error && (
        <p
          className="text-sm"
          role="alert"
          style={{ color: "var(--warn)", margin: 0 }}
        >
          {a.error}
        </p>
      )}
    </div>
  );
}
