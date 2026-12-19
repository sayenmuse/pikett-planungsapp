# Supabase-Integration: Team-Datenbank für die Pikett-Planungsapp

Ziel: Die App läuft weiterhin öffentlich auf GitHub Pages
(<https://sayenmuse.github.io/pikett-planungsapp/>), speichert die Daten aber
nicht mehr nur im Browser (`localStorage`), sondern in einer gemeinsamen
Supabase-Datenbank. Teammitglieder melden sich an, sehen denselben Plan und
bekommen Änderungen live (Realtime).

Dateien in diesem Ordner:

| Datei | Zweck |
| --- | --- |
| `schema.sql` | Tabellen, Zugriffsregeln (RLS), Trigger, Realtime – einmal im SQL Editor ausführen |
| `config.example.js` | Vorlage für Project URL + Publishable Key |
| `INTEGRATION.md` | Diese Anleitung |

---

## 1. Supabase-Projekt anlegen

1. Auf <https://supabase.com> mit dem separaten Google-Konto
   (`sayen.muse@gmail.com`) anmelden („Start your project“ → „Continue with
   GitHub“ ginge auch, Google passt aber zum bestehenden Konto).
2. **New project** anlegen:
   - Name: `pikett-planungsapp`
   - Database Password: ein starkes Passwort erzeugen und im Passwortmanager
     speichern (wird für die App selbst nicht gebraucht, nur für direkten
     Datenbankzugriff).
   - Region: möglichst nah, z. B. **Central EU (Frankfurt)** oder
     **West EU (Paris)**.
   - Plan: **Free** reicht für den Teamtest.
3. Warten, bis das Projekt bereit ist (ca. 1–2 Minuten).

## 2. Datenbankschema ausführen

1. Im Supabase Dashboard links **SQL Editor** öffnen → **New query**.
2. Den kompletten Inhalt von [`schema.sql`](schema.sql) einfügen → **Run**.
3. Erwartete Meldung: „Success. No rows returned.“
4. Das Skript ist idempotent: Bei Fehlern oder Updates einfach erneut
   ausführen. Unter **Table Editor** sollten danach die Tabellen `profiles`,
   `teams`, `team_members`, `people`, `assignments`, `blocks`,
   `swap_requests`, `team_settings` und `activity_log` sichtbar sein.

## 3. Anmeldung (Auth) konfigurieren

Im Dashboard: **Authentication → Sign In / Providers** bzw.
**Authentication → URL Configuration**.

### 3.1 E-Mail (Magic Link)

- Provider **Email** ist standardmässig aktiv. Für den Teamtest genügt der
  Magic Link: Benutzer gibt seine E-Mail ein und bekommt einen Anmeldelink.
  Ein Passwort ist dann nicht nötig.
- Optional unter **Authentication → Email Templates** den Betreff/Text des
  „Magic Link“-Mails auf Deutsch anpassen.

### 3.2 Google (optional)

- Provider **Google** aktivieren. Dafür braucht es eine OAuth-Client-ID aus
  der Google Cloud Console (APIs & Services → Credentials → OAuth client ID,
  Typ „Web application“). Als autorisierte Redirect-URI die von Supabase
  angezeigte Callback-URL eintragen
  (`https://DEIN-PROJEKT.supabase.co/auth/v1/callback`), danach Client-ID
  und Secret in Supabase hinterlegen.
- Für den ersten Teamtest ist Google nicht nötig – Magic Link reicht.

### 3.3 Site URL und Redirect URLs (wichtig!)

Unter **Authentication → URL Configuration**:

- **Site URL:** `https://sayenmuse.github.io/pikett-planungsapp/`
- **Redirect URLs** (alle eintragen):
  - `https://sayenmuse.github.io/pikett-planungsapp/`
  - `https://sayenmuse.github.io/pikett-planungsapp/**`
  - `http://localhost:8000/**` (lokaler Test, Port je nach Server anpassen)
  - `http://127.0.0.1:8000/**`

Ohne diese Einträge schlagen Magic Links und Google-Login nach der
Weiterleitung fehl („redirect URL not allowed“).

## 4. Project URL und Publishable Key übernehmen

1. Im Dashboard: **Project Settings → API** (bzw. **API Keys**).
2. Zwei Werte kopieren:
   - **Project URL** – z. B. `https://abcdefghijklmnopqrst.supabase.co`
   - **Publishable key** (beginnt mit `sb_publishable_…`; bei älteren
     Projekten heisst er **anon public** und beginnt mit `eyJ…`)
3. [`config.example.js`](config.example.js) als `config.js` ins
   App-Hauptverzeichnis kopieren und die Platzhalter ersetzen.
4. `config.js` darf ins öffentliche Repository – der Publishable Key ist für
   den Browser gedacht und wird durch die RLS-Regeln abgesichert.

> ⚠️ **Niemals** den **service_role Key** (Secret Key) ins Frontend oder ins
> Repository kopieren. Er umgeht alle Zugriffsregeln und gibt vollen
> Datenbankzugriff. Er wird für diese App gar nicht gebraucht.

## 5. Team und ersten Admin anlegen

Der erste Benutzer, der ein Team erstellt, wird automatisch Admin
(RPC `create_team` im Schema). Ablauf:

1. In der App (nach der Frontend-Anpassung, siehe Abschnitt 7) mit der
   eigenen E-Mail per Magic Link anmelden. Beim ersten Login legt ein
   Trigger automatisch eine Zeile in `profiles` an.
2. „Team erstellen“ → Name eingeben, z. B. `Pikett-Team`. Das erstellt Team,
   Admin-Mitgliedschaft und Standard-Einstellungen (`team_settings`).
3. Personen im Plan anlegen (Admin-Funktion) – oder Beispielteam importieren.
4. Teammitglieder einladen, zwei Wege:
   - **Einladungscode:** In der Tabelle `teams` steht ein `invite_code`
     (8 Zeichen). Wer sich angemeldet hat, kann in der App „Team beitreten“
     wählen und den Code eingeben (RPC `join_team`). Der Code steht in der
     App idealerweise in den Team-Einstellungen, nur für Admins sichtbar
     (RLS: `teams` ist für alle Mitglieder lesbar – wenn der Code geheim
     bleiben soll, später in eine eigene Tabelle mit Admin-Policy auslagern).
   - **Per E-Mail hinzufügen:** Die Person muss sich vorher einmal angemeldet
     haben. Dann kann der Admin sie über die RPC
     `add_team_member_by_email(team_id, email, role, person_id)` hinzufügen
     und dabei gleich mit einer Person im Plan verknüpfen.
5. **Wichtig:** Jedes Mitglied sollte in `team_members.person_id` mit seiner
   Person im Plan verknüpft sein. Nur dann darf es eigene Sperrtage
   pflegen (RLS vergleicht `blocks.person_id` mit dieser Verknüpfung).
   Der Admin setzt die Verknüpfung in der Teamverwaltung.

Alternativ geht das alles auch von Hand im **Table Editor**: Zeile in
`teams` anlegen, eigene `user_id` aus `profiles` kopieren, Zeile in
`team_members` mit `role = 'admin'` anlegen, Zeile in `team_settings` mit
derselben `team_id` anlegen. Der Weg über die App/RPC ist weniger
fehleranfällig.

## 6. Testablauf mit zwei Benutzern

1. **Benutzer A (Admin)** meldet sich an, erstellt das Team, legt 3–4
   Personen an, verknüpft sich selbst mit einer Person, führt die
   Auto-Planung für 4 Wochen aus.
2. **Benutzer B** meldet sich mit einer zweiten E-Mail an (anderer Browser
   oder privates Fenster), tritt per Einladungscode bei.
3. Admin verknüpft B mit einer Person im Plan (oder B wurde per E-Mail
   gleich mit Verknüpfung hinzugefügt).
4. Prüfen:
   - B sieht denselben Kalender wie A (gleiche Dienste, Sperrtage,
     Einstellungen).
   - B trägt eigene Ferien als Sperrtage ein → erscheinen bei A **live**
     ohne Neuladen (Realtime).
   - B versucht, Sperrtage einer anderen Person zu ändern oder einen Dienst
     zu verschieben → muss von der Datenbank abgelehnt werden (RLS) bzw. die
     UI blendet die Aktionen für Mitglieder aus.
   - B erstellt eine Tauschanfrage → A sieht sie live und genehmigt sie →
     die Dienste werden getauscht, Status steht auf `approved`.
   - A ändert eine Einstellung (z. B. Preset) → B sieht die Änderung live.
   - Abmelden und erneut anmelden: Daten sind noch da, kein `localStorage`
     nötig.
5. Optional in Supabase unter **Authentication → Users** und im
   **Table Editor** gegenprüfen, dass Profile, Mitgliedschaften und
   `activity_log` korrekt gefüllt werden.

## 7. Nötige Frontend-Änderungen (noch nicht umgesetzt)

Die bestehende App (`index.html`, `styles.css`, `app.js`) bleibt unverändert,
bis die Datenbank steht. Für die Anbindung sind folgende Schritte nötig:

1. **Supabase JS Client einbinden** – ohne Build-Schritt per CDN, z. B.
   `<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>`
   plus `config.js` (siehe Abschnitt 4). Alternative: reine REST-Aufrufe an
   `SUPABASE_URL/rest/v1/…` mit dem Publishable Key und dem Access Token des
   Benutzers – der Client ist deutlich weniger fehleranfällig (Auth,
   Realtime, Token-Refresh inklusive).
2. **Login-Ansicht:** Vor dem Kalender eine Anmeldeseite zeigen
   (E-Mail-Feld → `supabase.auth.signInWithOtp({ email, options: { emailRedirectTo } })`,
   optional Google-Button → `signInWithOAuth({ provider: 'google' })`).
   Session über `supabase.auth.onAuthStateChange` beobachten, Abmelden-Button
   in der Kopfzeile.
3. **Team-Auswahl:** Nach dem Login Mitgliedschaften laden
   (`team_members` + `teams`). Bei keinem Team: „Team erstellen“
   (`rpc('create_team')`) oder „Team beitreten“ (`rpc('join_team')`)
   anbieten. Aktives Team im `localStorage` merken (nur die `team_id`,
   keine Fachdaten).
4. **Laden/Speichern statt `localStorage`:** `loadState()`/`saveState()`
   durch Datenbankzugriffe ersetzen. Feld-Mapping App ↔ Datenbank:

   | App (`app.js`) | Tabelle / Spalten |
   | --- | --- |
   | `people[]` `{id, name, role, weight, active, color}` | `people` (gleiche Namen) |
   | `assignments[]` `{id, date, personId, slot, locked}` | `assignments` (`person_id`) |
   | `blocks[]` `{id, personId, start, end, reason, note}` | `blocks` (`person_id`, `start_date`, `end_date`) |
   | `swaps[]` `{id, fromId, toId, status, created, note}` | `swap_requests` (`from_assignment_id`, `to_assignment_id`, `requested_by`, `created_at`) |
   | `settings` `{preset, peoplePerDay, weekends, minRestDays, maxPerPerson, fairness, weekendBalance, avoidConsecutive, blockDays, onlyWeekends, weekdaysOnly, theme}` | `team_settings` (snake_case: `people_per_day`, `min_rest_days`, …) |

   IDs sind in der Datenbank UUIDs – die bisherige `uid()`-Funktion wird
   durch `crypto.randomUUID()` ersetzt oder die ID kommt von der Datenbank
   zurück (`insert … .select().single()`). Schreibaktionen (Drag & Drop,
   Auto-Planung, Tausch) werden einzelne `insert`/`update`/`delete`-Aufrufe
   statt „gesamten State speichern“. Die Auto-Planung kann weiterhin lokal
   rechnen und das Ergebnis als Batch schreiben (alte, nicht fixierte
   Dienste im Zeitraum löschen, neue einfügen).
5. **Rollen in der UI:** Eigene Rolle aus `team_members` lesen. Mitglieder
   sehen Kalender/Statistik, dürfen eigene Sperrtage und Tauschanfragen
   pflegen; Team-, Personen-, Einstellungs- und Planungsaktionen nur für
   Admins anzeigen. (Die Datenbank erzwingt das zusätzlich per RLS –
   UI-Ausblenden allein wäre kein Schutz.)
6. **Realtime-Subscriptions:** Pro aktivem Team einen Channel abonnieren:
   `postgres_changes` auf `people`, `assignments`, `blocks`,
   `swap_requests`, `team_settings` mit Filter `team_id=eq.<id>`. Bei Events
   den lokalen State aktualisieren und neu rendern. Beim Teamwechsel/
   Abmelden Channel schliessen (`removeChannel`).
7. **Offline-/Fallback-Verhalten:** Letzten geladenen Stand weiterhin im
   `localStorage` cachen (Schlüssel z. B. `pikett-planungsapp-cache-v1`),
   damit die App bei Netzproblemen lesbar bleibt; Schreibaktionen offline
   mit Hinweis blockieren statt still zu verlieren. Der bisherige
   JSON-Export/-Import bleibt als Backup nützlich; ein Import schreibt dann
   in die Datenbank (nur Admin).
8. **Aktivitätsprotokoll:** Wichtige Aktionen (Auto-Planung, Tausch
   genehmigt, Mitglied beigetreten) zusätzlich in `activity_log` schreiben.

## 8. Hinweise und offene Punkte

- **Free-Tier-Pause:** Supabase pausiert kostenlose Projekte nach ca. einer
  Woche ohne Aktivität. Vor einem Teamtest ggf. im Dashboard „Restore“
  klicken. Für den Dauerbetrieb wäre der Pro-Plan oder regelmässige
  Nutzung nötig.
- **E-Mail-Versand:** Der eingebaute Supabase-Mailversand ist für Tests
  limitiert (wenige Mails pro Stunde, Absender von Supabase). Für den
  echten Betrieb einen eigenen SMTP-Server unter
  **Authentication → Email** hinterlegen.
- **Einladungscode:** Aktuell für alle Teammitglieder lesbar (siehe
  Abschnitt 5). Für den Test ok, später ggf. einschränken oder Code
  rotierbar machen.
- **Tausch-Genehmigung:** Das Schema speichert Status und Entscheider; das
  eigentliche Tauschen der beiden `assignments` macht die App (Admin).
  Später könnte eine RPC `approve_swap(swap_id)` Tausch + Status atomar in
  einer Transaktion erledigen.
- **Theme-Einstellung:** `team_settings.theme` gilt fürs ganze Team; schöner
  wäre Theme pro Benutzer (lokal im Browser lassen).
- **Datenschutz:** Namen, Sperrtage (inkl. „Krank“) sind Personendaten.
  Nur Teammitglieder haben Zugriff (RLS), aber im Team sollte klar sein,
  wer was sieht. Region in der EU wählen (Abschnitt 1).
