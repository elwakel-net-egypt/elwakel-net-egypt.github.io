/* Where the data lives. Change one line to move from the local preview server
 * to Supabase (see README, section "النشر على GitHub Pages"). */
window.ELWAKEL_CONFIG = {
  dataSource: "local",              // "local" | "supabase"
  apiBase: "/api",                  // used by the local preview server
  supabase: {
    url: "",                        // https://<project-ref>.supabase.co
    anonKey: "",                    // the public anon key (safe in the browser, guarded by RLS)
    bucket: "receipts"
  }
};
