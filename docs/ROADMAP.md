# Roadmap

Abhakbare Meilensteine zu `docs/PLAN.md`. Eine neue Sitzung macht beim ersten offenen Punkt weiter. Nach jedem Meilenstein: Haken setzen, Abdeckung eintragen, README und CLAUDE.md prüfen.

## M0 Grundlagen
- [x] `docs/PLAN.md` (freigegeben am 7.12.2026)
- [x] `CLAUDE.md`, `docs/ROADMAP.md`
- [x] `LICENSE` (GPL-3.0), README nennt Forge und die Lizenz
- [x] Comprehensive Rules in `docs/rules/` (Fassung 6.11.2026)

## M1 Mitgelieferte Decks
- [x] `web/decks/*.txt` + `index.json`, fünf Beispieldecks, alle Commander-legal
- [x] Deckliste: Abschnitt „Mitgeliefert“, nicht löschbar, „Bearbeiten“ legt Kopie an
- [x] Am Tisch und beim Beitreten wählbar
- [x] `test/data/cards.json` (Offline-Kartendaten) + Werkzeug, das sie erzeugt
- [x] Test: Index vollständig, keine verwaisten Einträge, jedes Deck hat einen Commander
- [x] README: „Deck hinzufügen“

## M2 Forge-Import und Messung
- [x] `tools/forge-import.mjs` → `web/forge/cards.txt`, `tokens.txt`, `VERSION`
- [x] `web/core/forge/parse.js`, Test: alle Skripte parsen fehlerfrei
- [x] Registry der unterstützten Bausteine (Effekt-Typen, Auslöser, Statics, Ersetzungen, Schlüsselwörter, Kosten, Parameter, Valid-Eigenschaften, Bezüge, Zählungen); Merkmale pro Karte und pro Fähigkeit in `features.js`
- [x] `tools/coverage.mjs` neu: Anteil voll ausführbarer Karten, fehlende Bausteine nach Häufigkeit

## M3 Neuer Kern
- [x] Zustand, `act`/`view`/`legalActions`, Entscheidungen per Wiederholung, `rng.js`
- [x] Zonen (400.7), Wirken/Aktivieren/Verrechnen (601, 602, 608), Priorität (117), Auto-Pass mit Stopps und „Volle Kontrolle“ in der Engine
- [x] SBA (704), Mana und Kosten (Signets, Filterländer, Zusatzkosten, Bezahldialog), Commander (903), Ausscheiden (800.4a), Mulligan (103.5)
- [x] Ziele inkl. Spieler (115), Hexproof/Shroud/Protection (Ward ist ein Auslöser → M4)
- [x] Kampf mit Erstschlag-Segment (510.4), Angriff auf mehrere Gegner (802), Trampelschaden verteilen
- [x] Erste Forge-Effekte (Mana, Draw, DealDamage, Destroy, ChangeZone, Counter, Token, Pump, Life, Discard, Sacrifice, Tap, PutCounter, Mill, Charm)
- [x] Zufallsspiel-Test mit den mitgelieferten Decks + `invariants.js` (Zonen, Leben, Priorität)

## M4 Auslöser, Ersetzung, Layer
- [ ] Ereignisbus, APNAP mit Reihenfolgewahl (603.3b), LKI (603.10), Ward
- [ ] Schlüsselwort-Fähigkeiten aus Forge-`K:` (Equip, Cycling, Flashback, Enchant …), Adventure, Scry/Dig/Surveil
- [ ] Ersetzung und Verhinderung (614–616)
- [ ] Layersystem (613), Forge-Statics
- [ ] Alle Karten in `web/decks/` voll ausführbar

## M5 Bots und Simulation
- [ ] Bots Leicht / Mittel / Schwer auf Stapel und Priorität
- [ ] `invariants.js`
- [ ] Simulationstest: 4 Bots, Decks aus `web/decks/`, feste Seeds, bis Spielende

## M6 Oberfläche (erster großer Engine-Meilenstein mit M3–M5)
- [ ] Spielfeld auf `view`, Stapel, Priorität, Auto-Pass, „Volle Kontrolle“, Stopps
- [ ] Zielwahl auf Spieler und Objekte, Bezahldialog mit Überschreiben
- [ ] Solo-Modus als Tisch, alte Engine entfernt
- [ ] Playwright-Test: Mensch + 3 Bots im Browser bis Spielende

## M7 Netzwerk auf neuem Kern
- [ ] Gastgeber-Zustand, Aktionen als Nachrichten, Sichten pro Gerät, austauschbarer Transport

## M8 Rückfallebenen
- [ ] Oracle-Adapter, „manuell ausführen“ pro Fähigkeit

## M9 ff. Abdeckung
- [ ] Top 1000 ≥ 90 %
- [ ] Top 5000 ≥ 80 %
- [ ] alle Commander-legalen Karten

## Abdeckung (Verlauf)

| Datum | Forge | Oracle-Parser | kombiniert | Bemerkung |
|---|---|---|---|---|
| 7.12.2026 | 0 % | ca. 57 % (Top 5250, alte Messung) | – | Ausgangslage |
| 7.12.2026 | 1,1 % (nur Vanilla) | 54,3 % alle · 80,7 % Top 1000 · 83,4 % Decks | 54,3 % | M2: neues Messwerkzeug, 7671 Forge-Merkmale, in den Decks fehlen 566 |
| 7.12.2026 | 16,6 % alle · 24,1 % Top 1000 · 34,1 % Decks | unverändert | 56,8 % | M3: neuer Kern, erste Effekte; Auslöser/Statics fehlen noch (häufigste Lücken) |
