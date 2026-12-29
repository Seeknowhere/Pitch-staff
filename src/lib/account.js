// Optional accounts: sign in with Google, sign out, delete the account. Tono works the same
// without one.
import { useEffect, useState } from "react";
import { SUPABASE_KEY, SUPABASE_URL, sb } from "./supabase.js";

// Google sends people back here with ?code= (it worked) or ?error= (it didn't). Read it before
// Supabase tidies the address.
const back = new URLSearchParams(window.location.search);
const backError = back.get("error")
  ? back.get("error") === "access_denied"
    ? "Sign-in was cancelled."
    : "Sign-in didn't work. Please try again."
  : "";
export const cameFromSignIn = back.has("code") || !!backError;
if (backError) window.history.replaceState(null, "", window.location.pathname);

// is Google sign-in switched on in Supabase? Until it is, accounts stay hidden.
let ready = null;
const googleReady = () =>
  ready ||
  (ready = fetch(SUPABASE_URL + "/auth/v1/settings", {
    headers: { apikey: SUPABASE_KEY },
  })
    .then((r) => r.json())
    .then((s) => !!(s.external && s.external.google))
    .catch(() => {
      ready = null; // offline: ask again next time
      return false;
    }));

// start listening as soon as the app opens, so a sign-in that just came back gets finished
if (cameFromSignIn) sb();

const person = (user) =>
  user && {
    id: user.id,
    email: user.email || "",
    name:
      (user.user_metadata &&
        (user.user_metadata.full_name || user.user_metadata.name)) ||
      "",
  };

// -> { shown, user: { id, email, name } | null, busy, error, signIn, signOut, remove }
export function useAccount() {
  const [google, setGoogle] = useState(false);
  const [user, setUser] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(backError);
  useEffect(() => {
    let live = true;
    googleReady().then((on) => live && setGoogle(on));
    const { data } = sb().auth.onAuthStateChange((event, session) => {
      if (!live) return;
      setUser(person(session && session.user));
      if (event === "SIGNED_IN") setError("");
      setBusy(false);
    });
    // finishes a sign-in that just came back, and says so if it failed
    sb()
      .auth.initialize()
      .then(({ error: e }) => {
        if (!e) return;
        // drop the used code, so a refresh doesn't try it again
        if (cameFromSignIn)
          window.history.replaceState(null, "", window.location.pathname);
        if (live) setError("Sign-in didn't work. Please try again.");
      })
      .catch(() => {});
    return () => {
      live = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const run = async (job, failed) => {
    setBusy(true);
    setError("");
    try {
      const { error: e } = await job();
      if (e) throw e;
      return true;
    } catch {
      setError(failed);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return {
    shown: google || !!user,
    user,
    busy,
    error,
    signIn: () =>
      run(
        () =>
          sb().auth.signInWithOAuth({
            provider: "google",
            options: {
              redirectTo: new URL("./", window.location.href.split(/[?#]/)[0])
                .href,
              // let people with several Google accounts choose
              queryParams: { prompt: "select_account" },
            },
          }),
        "Couldn't reach Google sign-in. Check your internet and try again.",
      ),
    // only this phone; other phones stay signed in
    signOut: () =>
      run(
        () => sb().auth.signOut({ scope: "local" }),
        "Couldn't sign out. Please try again.",
      ),
    remove: async () => {
      const gone = await run(
        () => sb().rpc("delete_my_account"),
        "Your account wasn't deleted. Check your internet and try again.",
      );
      if (gone)
        await sb()
          .auth.signOut({ scope: "local" })
          .catch(() => {});
      return gone;
    },
  };
}
