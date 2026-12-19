# Pikett-Planungsapp

Eine moderne Web-App zur Planung von Pikett- und Bereitschaftsdiensten – **mit Login
und gemeinsamer Team-Datenbank** (Supabase), damit alle Teammitglieder denselben
Plan sehen und Änderungen live synchronisiert werden. Kein Build-Schritt nötig
(HTML, CSS, Vanilla JavaScript + Supabase-JS-Client per CDN).

**Live:** https://sayenmuse.github.io/pikett-planungsapp/

## Login & Team

1. **Registrieren oder anmelden:** E-Mail + Passwort (Registrieren / Anmelden),
   alternativ **Magic Link** per E-Mail ohne Passwort. „Passwort vergessen?“
   sendet eine Reset-Mail. Nach der Registrierung ggf. Bestätigungs-Mail anklicken.
2. **Team erstellen oder beitreten:** Wer ein Team erstellt, wird **Admin** und
   erhält einen **Einladungscode** (oben in der App sichtbar, per Klick kopierbar).
   Teammitglieder melden sich an und treten mit dem Code bei.
3. **Mitglieder verwalten (Admin):** Im Bereich *Team* unter „Mitglieder & Zugänge“
   Mitglieder per E-Mail hinzufügen (sie müssen sich vorher einmal angemeldet
   haben), Rollen ändern und Logins mit Personen im Plan verknüpfen.
4. **Rollen:** Admins dürfen alles (Personen, Planung, Einstellungen, Tausche
   genehmigen). Mitglieder sehen den Plan, pflegen **eigene Sperrtage** und
   erstellen **eigene Tauschanfragen**. Dafür muss ihr Login mit einer Person
   verknüpft sein (Schritt 3).
5. Mehrere Teams sind möglich – oben links lässt sich das aktive Team wechseln.
   Der Sync-Status (Online / Synchronisieren / Offline) steht oben rechts.

## Supabase-Konfiguration

Die Verbindung steht in [`config.js`](config.js): Project URL +
**Publishable Key** (öffentlich, durch Row Level Security abgesichert).
⚠️ Niemals den `service_role`-Key (Secret) ins Frontend oder Repository kopieren!
Datenbankschema: [`supabase/schema.sql`](supabase/schema.sql) (im Supabase
SQL Editor ausführen, idempotent), Anleitung: [`supabase/INTEGRATION.md`](supabase/INTEGRATION.md).
In Supabase müssen unter *Authentication → URL Configuration* die Site URL
(`https://sayenmuse.github.io/pikett-planungsapp/`) und Redirect URLs
(Pages + `http://localhost:8000/**`) eingetragen sein, sonst funktionieren
Magic Links und Bestätigungs-Mails nicht.

## Startanleitung (lokal)

**Variante 1 – einfach öffnen:**
`index.html` im Browser öffnen. Für Login/Magic Link ist Variante 2 nötig.

**Variante 2 – lokaler Webserver (empfohlen für manche Browser):**

```bash
cd pikett-planungsapp
python3 -m http.server 8000
# danach http://localhost:8000 im Browser öffnen
```

Alternativ mit Node: `npx serve .`

**Variante 3 – GitHub Pages:** Repository-Einstellungen → *Pages* → Branch `main`, Ordner `/ (root)` → Speichern.
Die App ist danach unter der angezeigten GitHub-Pages-Adresse erreichbar.

## Funktionsumfang

- **Kalender:** Monatskalender und Listenansicht mit Monatsnavigation, Heute-Button,
  Markierung von Wochenenden, unbesetzten Tagen, Sperrtagen und Konflikten.
- **Drag & Drop:** Personen aus der Team-Leiste auf Tage ziehen; Dienste zwischen Tagen ziehen;
  Dienst auf einen anderen Dienst ziehen zum Tauschen.
  Auf Touch-Geräten: Person oder Dienst antippen, danach Zieltag bzw. Zieldienst antippen.
- **Teamverwaltung:** Personen hinzufügen, bearbeiten, deaktivieren und löschen –
  mit Farbe, Rolle und Pensum/Gewichtung (z. B. 50 % = etwa halb so viele Dienste).
- **Sperrtage:** Abwesenheiten pro Person mit Zeitraum und Grund
  (Ferien / Krank / Wunschfrei / Sonstiges) plus Notiz.
  Die automatische Planung respektiert sie; manuelle Dienste an Sperrtagen werden als Konflikt markiert.
- **Standard-Presets:** Wochenpikett, Tagespikett, Wochenendpikett, Werktage,
  Haupt + Backup und 14-Tage-Rotation – per Klick auswählbar.
- **Feine Einstellungen:** Personen pro Tag, Wochenenden ein/aus,
  Mindestabstand/Ruhezeit, maximale Dienste pro Person im Zeitraum,
  faire Verteilung nach Pensum, Wochenend-Ausgleich, Folgetage vermeiden,
  Design hell/dunkel/automatisch.
- **Automatische Planung:** für einen wählbaren Zeitraum, mit Bericht über
  geplante Dienste, Lücken, gelockerte Regeln und Konflikte.
  Fixierte Dienste (🔒) werden nie ersetzt; bestehende Dienste können wahlweise
  ersetzt oder nur ergänzt werden.
- **Tauschmöglichkeiten:** direktes Tauschen im Kalender sowie Tauschanfragen
  mit Genehmigen/Ablehnen; vor dem Tausch wird auf Sperrtage und Doppeldienste geprüft.
  Pro Tag gibt es Ersatzvorschläge (am wenigsten belastete verfügbare Personen).
- **Statistik & Fairness:** Dienste und Wochenenden pro Person, Anteil vs. Soll-Anteil nach Pensum,
  Übersicht über Konflikte und offene Tauschanfragen.
- **Export/Import:** CSV (Excel-freundlich), Kalenderdatei (.ics, z. B. für Outlook/Google/Apple),
  Textplan sowie JSON-Backup zum Sichern und Wiederherstellen aller Daten.
- **Beispielteam:** Ein Klick lädt klar gekennzeichnete Beispieldaten inkl. Sperrtagen
  und erstellt gleich einen Auto-Plan zum Ausprobieren.
  Die App selbst startet leer; alle Daten lassen sich mit Bestätigung zurücksetzen.

## Datenhaltung

Alle Team-Daten (Personen, Dienste, Sperrtage, Tauschanfragen, Einstellungen)
liegen in der **Supabase-Datenbank** (Region Zürich) und werden per Realtime
zwischen allen angemeldeten Teammitgliedern synchronisiert. Zugriffsregeln
(Row Level Security) sorgen dafür, dass nur Teammitglieder ihre Daten sehen
und Mitglieder nur Eigenes ändern können.

Wichtig zu wissen:

- Im Browser (`localStorage`) liegen nur ein Cache des letzten Stands
  (Offline-Anzeige), das gewählte Team und das Design (hell/dunkel).
- Änderungen werden automatisch gespeichert; der Sync-Status oben rechts
  zeigt Online / Synchronisieren / Offline.
- Für ein Backup weiterhin regelmässig das **JSON-Backup** exportieren
  (Bereich *Statistik*); Import ersetzt die Team-Daten (nur Admin).
- Namen und Sperrtage (inkl. „Krank“) sind Personendaten – im Team klären,
  wer was sehen darf.

## Dateien

| Datei | Zweck |
|---|---|
| `index.html` | Struktur, Login-/Team-Ansichten und alle Bereiche der App |
| `styles.css` | Modernes responsives Design, hell/dunkel |
| `app.js` | Gesamte Logik: Login, Team-Sync (Supabase/Realtime), Kalender, Drag & Drop, Auto-Planung, Tausch, Export |
| `config.js` | Supabase Project URL + Publishable Key (öffentlich) |
| `supabase/schema.sql` | Datenbankschema, RLS-Regeln, RPCs |
| `supabase/INTEGRATION.md` | Einrichtungs-Anleitung |
| `README.md` | Diese Anleitung |

## Technik

Vanilla HTML/CSS/JavaScript, keine Frameworks; einziger CDN-Client ist der Supabase-JS-Client (Auth, Datenbank, Realtime).
Funktioniert in aktuellen Browsern (Desktop und Mobil). HTML5-Drag-&-Drop auf dem Desktop,
Antipp-Bedienung auf Touch-Geräten.
