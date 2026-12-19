// ============================================================================
// Supabase-Konfiguration – VORLAGE (keine echten Werte eintragen und committen,
// bevor das Projekt angelegt ist; siehe INTEGRATION.md)
//
// So verwenden:
//   1. Diese Datei nach ../config.js kopieren (ins App-Hauptverzeichnis).
//   2. Die beiden Platzhalter durch die Werte aus dem Supabase Dashboard
//      ersetzen: Project Settings → API → "Project URL" und
//      "Publishable key" (früher "anon public" Key).
//   3. In index.html vor app.js einbinden:
//        <script src="config.js"></script>
//
// ⚠️ WARNUNG: Hier darf NUR der Publishable/Anon Key stehen. Dieser Key ist
// für den Browser gedacht und durch Row Level Security abgesichert.
// Der "service_role" Key (Secret Key) umgeht alle Zugriffsregeln und darf
// NIEMALS im Frontend, in GitHub oder sonst öffentlich landen!
// ============================================================================

window.PIKETT_SUPABASE_CONFIG = {
  // z. B. "https://abcdefghijklmnopqrst.supabase.co"
  SUPABASE_URL: "https://DEIN-PROJEKT.supabase.co",

  // Publishable Key (beginnt mit "sb_publishable_…" oder als JWT mit "eyJ…")
  SUPABASE_PUBLISHABLE_KEY: "DEIN_PUBLISHABLE_KEY",
};
