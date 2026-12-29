// The one connection to Supabase: battles (Realtime) and accounts (Auth) share it.
import { createClient } from "@supabase/supabase-js";

export const SUPABASE_URL = "https://hfppyeopomuggsdqtuuz.supabase.co";
// publishable key: safe to ship in the app. What it can reach is decided by the rules in the
// database, see supabase/setup.sql. Never put a secret or service_role key here.
export const SUPABASE_KEY = "sb_publishable_BVcu6fPk2CDYsTLw5-qxgw_fpUBV5-7";

let client = null;
export const sb = () =>
  client ||
  (client = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { flowType: "pkce" },
  }));
