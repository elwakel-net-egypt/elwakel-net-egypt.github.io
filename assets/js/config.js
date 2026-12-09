/* Where the data lives. The store runs on Supabase (project elwakel-store).
 * The key below is the publishable (anon) key: it is safe in the browser
 * because every table is protected by row-level security. */
window.ELWAKEL_CONFIG = {
  dataSource: "supabase",
  apiBase: "/api",
  supabase: {
    url: "https://qayxtikxweltoqxizssp.supabase.co",
    anonKey: "sb_publishable_VB2v0rnCgAJJcedF_4VjXw_xRiyO4O_",
    bucket: "receipts"
  }
};
