// ============================================================================
// Supabase-Konfiguration der Pikett-Planungsapp
//
// Project URL und Publishable Key stehen im Supabase Dashboard unter
// Project Settings → API. Der Publishable Key ist für den Browser gedacht
// und wird durch Row Level Security (RLS) abgesichert – er darf öffentlich
// im Repository stehen.
//
// ⚠️ WARNUNG: Hier darf NUR der Publishable/Anon Key stehen.
// Der "service_role" Key (Secret Key) umgeht alle Zugriffsregeln und darf
// NIEMALS im Frontend, in GitHub oder sonst öffentlich landen!
// ============================================================================

window.PIKETT_CONFIG = {
  SUPABASE_URL: "https://mdmkyiaoimbvdoizgnst.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_Z7OqUnueN-sEwcoC_w_ZSw_XELqkwt9",
};
