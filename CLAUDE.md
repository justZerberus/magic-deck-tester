# Magic Deck Tester – Arbeitsnotizen für Claude

Commander-App (4 Spieler, regelkonform wie MTG Arena). Web-App ohne Build-Schritt in `web/` (Preact + htm), Android-Hülle in `app/` (WebView lädt `web/` aus den Assets), Browser-Version über GitHub Pages (`web/`).

**Zuerst lesen:** `docs/PLAN.md` (Architekturentscheidung, Begründungen), `docs/ROADMAP.md` (was fertig ist, was als Nächstes kommt; der Abschnitt „Übergabe“ oben sagt, wo die letzte Sitzung stehen geblieben ist). Nach jedem Meilenstein beide Dateien und `README.md` aktualisieren, am Ende einer Sitzung die Übergabe.

## Grundsatz

Der Spieler trifft nur echte Entscheidungen (Ziele, Modi, welche Karte, „may“, Reihenfolge eigener Auslöser). Alles andere erledigt die Engine.

## Aufbau

- `web/engine/` – Reste der alten Engine (seit M6 entfernt), die weiter gebraucht werden:
  - `deck.js` (Decklisten-Import, Commander-Erkennung, Prüfung), `scryfall.js` (API, `normalize`), `mana.js` (Bezahlen, Auto-Tap),
  - `cards.js` + `effects.js` (Oracle-Text-Parser, nur noch für den Abdeckungsvergleich in `tools/coverage.mjs`).
- `web/core/` – neuer Regelkern (ab M3): ein gemeinsamer JSON-Zustand für alle Spieler, Objekte und den Stapel. Siehe `docs/PLAN.md` §2. Die App nutzt ihn seit M6.
  - `game.js`: `newGame`, `act(state, seat, action)` (einziger Weg, ein Spiel zu ändern), Schleife (SBA → Priorität mit Auto-Pass → Schritte), Wirken/Aktivieren/Verrechnen, Kosten, `legalActions`, `autoplay`.
  - `ask.js`: Entscheidungen per Wiederholung. Engine-Code ruft `ask(s, q)`; fehlt die Antwort, wirft es `Ask`, `act` speichert `s.decision = {seat, ask, base, journal}` und spielt beim Antworten ab `base` neu ab. Daraus folgt: Engine-Code muss deterministisch sein und Fragen bei der Wiederholung in derselben Reihenfolge stellen.
  - `triggers.js` (Ereignisse → Auslöser, APNAP, verzögerte Auslöser), `replace.js` (Ersetzung 614 über Hooks in `zones.js`), `statics.js` (Layer 613 und Forge-Statics: Kostensenkung, alternative Kosten, MayPlay, Kampfregeln, Wirkungsdauer), `keywords.js` (Schlüsselwörter aus `K:` als Fähigkeiten: Equip, Cycling, Suspend …).
  - Leistung: `readOnly(s, fn)` aus `statics.js` berechnet die aktiven Statics und die Eigenschaften jedes Objekts einmal für einen rein lesenden Abschnitt (`legalActions`, `view`, SBA-Prüfung, Kosten, Ziele, Auslöser sammeln). Darin nichts am Zustand ändern; `ch()`-Ergebnisse nie verändern (sie werden geteilt). Außerhalb davon berechnet jedes `ch()` alle Statics neu: Schleifen mit `valid()`/`ch()` über viele Objekte (Auswahllisten, Schaden, Kampf) in `readOnly` legen, das ist die häufigste Ursache für „langsam“ im Fuzz.
  - `manual.js` (M8): „von Hand ausführen“. `manual(s, sa, p, why, auto)` fragt `kind: 'manual'`; Antworten sind Listen von Änderungen (`editError` prüft, `applyEdits` führt aus), `true` (erledigt) oder `'auto'`. `execute()` fragt pro Knoten mit Lücken (`missing(nodeFeatures(...))`), `game.js` bietet Karten/Fähigkeiten mit Lücken „von Hand“ an (`manual: true`, Bots ignorieren sie). `def(...).gaps` listet die Lücken einer Karte.
  - `bot.js`: `botAction(view, level)` entscheidet nur aus der Sicht des Platzes (plus Kartendefinitionen), `botStep(s, seat, level, memo)` führt den Zug aus (ungültige Wahl → Standardantwort, sonst Abbrechen), `botGame(s, levels, {onMove})` spielt eine Partie mit Bots zu Ende. Stufen: `easy`, `medium`, `hard`; Stopps pro Stufe in `defaultSettings` (`state.js`). Zielfragen tragen `harmful` (aus `harmful()` in `forge/ability.js`).
  - `state.js` (Zustand, Eigenschaften `ch(s, o)`, `thisTurn(s)` für „diesen Zug“, `playerController(s, seat)` für 724 „einen Spieler steuern“: `s.turn.controller`/`combatController`, `app.js` leitet Fragen dorthin), `zones.js` (Zonenwechsel mit neuer id 400.7, LKI), `ops.js` (Ziehen, Schaden, Zerstören, Spielsteine …), `sba.js` (704, Ausscheiden 800.4a), `combat.js`, `mana.js` (Manaquellen, Auto-Bezahlen), `costs.js`, `db.js` (Kartendefinitionen aus Forge + Scryfall; Schlüssel mit `#text:Alt>Neu` bzw. `#box:<andere Karte>` sind textgeänderte Fassungen, 612), `rng.js`, `view.js` (Sicht pro Spieler), `invariants.js` (`invariants(s)`, `leaks(s, view)`).
- `web/core/forge/` – Forge-Skripte: `parse.js`, `features.js`, `registry.js`, `eval.js` (Valid$, Defined$, Zahlen/Count$), `ability.js` (Fähigkeitsbaum, Ziele, Verrechnung, `effect()`), `effects/*.js` (ein Modul pro Effektfamilie).
- `web/forge/` – importierte Forge-Skripte (Daten, von `tools/forge-import.mjs` erzeugt, nicht von Hand ändern).
- `web/decks/` – mitgelieferte Decklisten (`*.txt`) und `index.json`.
- `web/board.js` – Spielfeld, nur aus `view(s, seat)`; jede Eingabe geht als Aktion über `send(action)` (lokal, Zuschauer, WLAN-Gast gleich). Dialoge pro Frageart (`DIALOGS`), vorbelegt mit `ask.default`; Bestätigen-Knopf hat die Klasse `confirm` (der Browser-Test klickt ihn).
- `web/app.js` – hält den Zustand (`localStorage['mdt.core']`: `{s, seats, setup, me}`), lädt Forge-Skripte beim ersten Spiel, Bots per `botStep`, Solo = Tisch mit `dummy`-Gegnern, WLAN-Gastgeber schickt `{t:'view'}`, Gäste `{t:'act', action}`.
- `web/decks.js`, `web/ui.js`, `web/lan.js` (PeerJS-Transport) – Deckliste/Editor, Hilfen, Netzwerk.
- `tools/` – Werkzeuge (Abdeckung, Import). Laufen in Node 22, nie in der App.
- `test/e2e.mjs` – Browser-Test mit Playwright (`npm run test:e2e`, nicht Teil von `npm test`): du + 3 Bots bis Spielende, dann Solo. Läuft offline (Kartendaten aus `test/data/cards.json`, fremde Hosts blockiert).
- `test/` – `node --test`. `test/data/` enthält Offline-Kartendaten für Tests. `test/core-helpers.js`: `table([...])` baut eine Spielsituation (Hand, Schlachtfeld, Bibliothek pro Platz), `find`, `passRound`, `answer`. Kern-Tests nach Bereich: `core-triggers`, `core-replace`, `core-layers`, `core-keywords`, `core-library`, `core-costs`, `core-effects`, `core-stack` (Kopien, Wirken aus anderen Zonen), `core-cards` (einzelne Deckkarten), `core-manual` (von Hand, M8), `core-blocks` (M9-Bausteine, je eine Karte pro Baustein), `core-bots` (Bots, Invarianten, 4-Bot-Simulation bis Spielende).
- `docs/rules/MagicCompRules-20261106.txt` – Comprehensive Rules.

## Konventionen

- Code-Kommentare und Bezeichner auf Englisch, alles für Nutzer (UI, README, Doku) auf Deutsch.
- Regelentscheidungen im Code nennen die Regelnummer: `// 704.5a`.
- Kein Build-Schritt, keine Laufzeit-Abhängigkeiten außer `web/vendor/`. Reine ES-Module, der Kern (`web/core/`) ohne DOM, damit er in Node läuft.
- Im Kern kein `Math.random`/`Date.now`: Zufall nur über den Seed im Zustand (Wiederholbarkeit, Netzwerk).
- Abkürzungen mit bekannter Grenze bekommen einen Kommentar `// shortcut: <Grenze>, <wann ausbauen>`.
- Kleine Commits, Tests zuerst oder gleichzeitig. Branch `claude/…`; die CI läuft nur auf `main` und in Pull Requests (nicht auf `claude/**`, Nutzerwunsch), also vor jedem Push `npm test` lokal.
- README-Texte: kurz, Deutsch, keine Werbesprache.

## Befehle

```bash
npm test                          # alle Tests (Node 22, offline)
npm run test:live                 # Abgleich mit echten Scryfall-Daten (Netz)
npm run test:e2e                  # Browser-Test (Playwright + Chromium; in Cloud-Sitzungen vorinstalliert)
python3 -m http.server -d web     # App im Browser: http://localhost:8000
node tools/coverage.mjs           # Abdeckung Forge/Oracle/kombiniert + fehlende Bausteine (--decks, --cards N, --feature X)
node tools/fuzz.mjs 8 1           # Bots spielen Zufallsdecks aus voll unterstützten Karten; listet Laufzeitfehler (Partien, Seed, --cards a,b oder a;b bei Namen mit Komma, --only N; FUZZ_TRACE=1 protokolliert jede Aktion)
node tools/missing.mjs "Karte"    # welche Forge-Bausteine einer Karte fehlen
node tools/valid-audit.mjs        # Valid-Teile mit Argument („LostLifeThisTurn GE3“), die zur Laufzeit scheitern, obwohl der Scanner sie zulässt
node tools/smoke.mjs 1000         # jede voll unterstützte Top-Karte in einer Standardsituation wirken + Fähigkeiten aktivieren; listet nicht angebotene, abgelehnte, hängende (--from K, --only "Karte"; braucht den Scryfall-Cache von coverage.mjs)
node tools/forge-import.mjs       # Forge-Skripte → web/forge/ (Sparse-Clone; --forge <Checkout> nimmt einen vorhandenen)
NODE_USE_ENV_PROXY=1 node tools/test-cards.mjs  # Testdaten der Deckkarten (Proxy-Schalter nur in Cloud-Sitzungen)
./gradlew assembleDebug           # APK (Android SDK nötig, läuft im CI)
```

## Forge-Skripte

- `web/forge/cards.txt`: ein Block pro Karte (Leerzeile dazwischen), `Oracle:`/`DeckHints:` usw. entfernt. Nachschlagen über `indexScripts()` mit dem Scryfall-Namen (`"A // B"` bei Split/DFC/Adventure, sonst Vorderseite).
- `web/forge/tokens.txt`: Blöcke beginnen mit `@<Dateiname>` (so verweisen `TokenScript$` darauf).
- Neuer Effekt: in `web/core/forge/effects/<familie>.js` `effect('Name', ['Param', …], (s, sa, p) => …)`, Modul in `effects/index.js` eintragen. Die Parameter werden damit als unterstützt gemeldet; `node tools/coverage.mjs --feature api:Name` zeigt, welche Karten das freischaltet. Unbekannte Valid-/Count-Teile werfen einen Fehler: bei der Verrechnung wird der Teil protokolliert und übersprungen, in `legalActions` wird die Karte nicht angeboten.
- `web/core/forge/features.js` zerlegt ein Skript in Merkmale (`api:Draw`, `api:Draw.NumCards`, `valid:YouCtrl`, `count:Valid`, `cost:Sac`, `kw:Flying`, `defined:Remembered` …). `registry.js` hält, was die Engine kann; jedes Effektmodul meldet dort seine Merkmale an (`support(...)`). Eine Karte gilt als voll ausführbar, wenn kein Merkmal fehlt.
- Forges Java-Code als Referenz: `git clone --depth 1 --filter=blob:none --sparse https://github.com/Card-Forge/forge` und `git sparse-checkout set forge-game/src/main/java/forge/game` (Effekte in `ability/effects/*Effect.java`, Valid-Eigenschaften in `card/CardProperty.java`, Zählungen in `ability/AbilityUtils.java`).

## Netzwerk in Cloud-Sitzungen

Umgebung „magic-deck-tester“ erlaubt `api.scryfall.com`, `data.scryfall.io` (Bulk-Daten), `magic.wizards.com`, `media.wizards.com` (Regeln). GitHub geht über git (`git clone --depth 1 --filter=blob:none --sparse https://github.com/Card-Forge/forge`), `raw.githubusercontent.com` per curl. `api.github.com` ist ohne Token gesperrt.

Scryfall-Bulk „Oracle Cards“ (mit `edhrec_rank`): `curl -s -A 'mdt-tools/1.0' https://api.scryfall.com/bulk-data` → `oracle_cards.jsonl_download_uri`. Nicht ins Repo legen (25 MB).
