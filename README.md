# Pikett-Planungsapp

Eine moderne, eigenständige Web-App zur Planung von Pikett- und Bereitschaftsdiensten.
Sie läuft komplett im Browser – **ohne Build-Schritt, ohne Server und ohne externe Abhängigkeiten**
(nur HTML, CSS und Vanilla JavaScript).

## Startanleitung

**Variante 1 – einfach öffnen:**
`index.html` im Browser öffnen. Fertig.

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

Alle Daten (Personen, Dienste, Sperrtage, Tauschanfragen, Einstellungen) werden
ausschliesslich **lokal im Browser** im `localStorage` gespeichert (Schlüssel `pikett-planungsapp-v1`).
Es werden keine Daten an einen Server gesendet.

Wichtig zu wissen:

- Die Daten sind an Browser und Gerät gebunden. Für ein anderes Gerät das **JSON-Backup**
  exportieren (Bereich *Statistik*) und dort importieren.
- Browserdaten löschen („Website-Daten löschen“) entfernt auch den Plan – deshalb regelmässig Backup erstellen.
- Es gibt keine Benutzerkonten und keine Mehrbenutzer-Synchronisation; die App ist für eine planende Person gedacht.

## Dateien

| Datei | Zweck |
|---|---|
| `index.html` | Struktur und alle Bereiche der App |
| `styles.css` | Modernes responsives Design, hell/dunkel |
| `app.js` | Gesamte Logik: Kalender, Drag & Drop, Auto-Planung, Tausch, Export |
| `README.md` | Diese Anleitung |

## Technik

Vanilla HTML/CSS/JavaScript, keine Frameworks, keine CDN-Einbindungen.
Funktioniert in aktuellen Browsern (Desktop und Mobil). HTML5-Drag-&-Drop auf dem Desktop,
Antipp-Bedienung auf Touch-Geräten.
