# Plan: Regelkonforme 4-Spieler-Commander-Engine

Stand: 7.12.2026. Grundlage: Code-Stand `92321d5`, Forge-Commit `894c73f` (7.12.2026), Comprehensive Rules vom 6.11.2026, Scryfall-Bulk „Oracle Cards“ vom 7.12.2026.

## 1. Befund

### Ist die Aufteilung „ein Game pro Platz“ das Grundproblem?

Ja. Belege aus dem Code:

- **Kein gemeinsamer Stapel.** Jedes `Game` hat einen eigenen `stack` und verrechnet ihn sofort (`run()` → `resolveTop()`). Priorität über Plätze hinweg (117) lässt sich so nicht bauen: Ein Spontanzauber von Platz 2 hat keinen Stapel, auf den er im Zug von Platz 1 gelegt werden könnte.
- **Gegner sind Zusammenfassungen.** `s.opps` enthält Leben, Gift, Commanderschaden und Handkartenzahl. `table.sync()` gleicht Lebensänderungen über Differenzen ab. Effekte auf fremde Objekte laufen über Sonderwege (`hit`, `oppDo`, `broadcast`), die für jede Effektart einzeln gebaut werden müssen.
- **Objekte gehören einem Platz.** Kontrollwechsel (Forge `GainControl`, 305 Karten) ist unmöglich, weil ein Objekt im Zustand seines Platzes lebt. Auren auf Spielern (Curses) haben keinen Spieler, an den sie sich hängen können.
- **Auslöser sehen nur den eigenen Platz.** „Whenever an opponent casts a spell“ (Rhystic Study) oder „Whenever an opponent draws“ (Smothering Tithe) bekommen das Ereignis nie zu sehen. APNAP (603.3b) braucht eine gemeinsame Sammelstelle für Auslöser aller Spieler.
- **Layer (613) brauchen alle Permanents.** „Creatures your opponents control get −1/−1“ muss beim Berechnen jeder Kreatur alle Quellen am Tisch kennen.
- **Kampf greift schon jetzt quer.** `combatDamage()` schreibt Schaden direkt in die Objekte anderer `Game`-Instanzen. Das ist ein Zeichen dafür, dass die Grenze falsch gezogen ist.

Ein schrittweiser Umbau würde jede dieser Stellen einzeln aufbrechen und am Ende trotzdem einen gemeinsamen Zustand brauchen.

### Entscheidung: Kern neu bauen, Randmodule übernehmen

Der Regelkern (`game.js`, `table.js`, `bot.js`) wird neu geschrieben, mit **einem** Spielzustand für alle Spieler, alle Objekte und den Stapel. Was nicht vom Kern abhängt, bleibt:

| Übernommen | Wie |
|---|---|
| `engine/deck.js` (Import, Commander-Erkennung, Prüfung) | unverändert |
| `engine/scryfall.js` (API, `normalize`) | unverändert, plus Bulk-Daten für Werkzeuge |
| `engine/mana.js` (`pay`, `autoTapPlan`, Kosten) | weiterverwendet, um Forge-Kostenformat erweitert |
| `engine/cards.js`, `engine/effects.js` (Oracle-Parser) | nur noch für den Abdeckungsvergleich in `tools/coverage.mjs` (siehe 3.4) |
| `decks.js`, `ui.js`, `style.css` | weiterverwendet, `decks.js` bekommt mitgelieferte Decks |
| UI-Bausteine aus `board.js` (`CardView`, `Modal`, `Pick`, `Scry`, `Modes`, `PayDialog`) | in die neue Spieloberfläche übernommen |
| `lan.js` (PeerJS, Herzschlag, Raumcode) | wird eine austauschbare Transportschicht |
| Tests für Deck, Mana, Oracle-Parser | bleiben; Tests der alten Engine werden auf die neue übertragen, wo die Regel gleich bleibt |

Die alte Engine bleibt lauffähig, bis die neue Oberfläche fertig ist (Meilenstein 6). So funktionieren APK und Browser-Version nach jedem Commit. *Stand M6: entfernt; aus `web/engine/` bleiben `deck.js`, `scryfall.js`, `mana.js`, `cards.js`, `effects.js`.*

## 2. Architektur des neuen Kerns

```
web/core/            Regel-Engine (läuft in Browser und Node, keine DOM-Abhängigkeit)
  state.js           Spielzustand als reines JSON
  game.js            act(state, seat, action), legalActions; Schritte und Priorität (117, 500–514),
                     Wirken (601), Aktivieren (602), Verrechnen (608), Kosten
  zones.js           Zonenwechsel, neue Objekte (400.7), LKI
  sba.js             Zustandsbasierte Aktionen (704)
  triggers.js        Ereignisse, Auslöser, APNAP (603)
  replace.js         Ersetzung und Verhinderung (614–616)
  statics.js         Layersystem (613) und Forge-Statics
  keywords.js        Schlüsselwörter aus Forge-`K:` als Fähigkeiten
  combat.js          Kampf inkl. Erstschlag-Segment (506–511)
  targets.js         Ziele inkl. Spieler, Hexproof/Shroud/Ward/Protection (115, 702)
  costs.js           Kosten, Commander-Steuer, Reduktionen
  commander.js       Kommandozone, Commanderschaden, 903.9a/b
  rng.js             deterministischer Zufall (Seed im Zustand)
  view.js            gefilterte Sicht je Spieler (verdeckte Informationen)
  invariants.js      Prüfregeln für Tests und Simulation
  forge/             Forge-Skripte: Parser und Interpreter
  oracle/            Adapter für den alten Oracle-Parser
  bot.js             Bots (Leicht/Mittel/Schwer)
web/net/             Transport (PeerJS jetzt, WebSocket-Server später)
web/forge/           importierte Forge-Skripte (Daten)
web/decks/           mitgelieferte Decks + index.json
```

### 2.1 Zustand und Aktionen

- **Ein Zustand** (`state`): Spieler (Leben, Gift, Commanderschaden, Manapool, Hand, Bibliothek, Friedhof, Kommandozone), Schlachtfeld, Exil, Stapel, alle Objekte mit Besitzer und Beherrscher, Zug/Segment/Priorität, fortlaufende Effekte mit Zeitstempel, verzögerte Auslöser, offene Entscheidung, Protokoll, Zufallszustand. Alles ist JSON. Damit funktionieren Speichern, Netzwerk und Tests ohne Sonderfälle.
- **Aktionen sind Nachrichten**: `{seat, t: 'pass'}`, `{seat, t: 'cast', obj, …}`, `{seat, t: 'answer', value}` usw. `game.act(seat, action)` prüft, ob der Platz handeln darf, und führt aus. Eine ungültige Aktion ändert nichts.
- **Entscheidungen mitten in einem Effekt** (Ziel, Abwerfen, „may“) laufen über *Wiederholung mit aufgezeichneten Antworten*: Ein Effekt ist eine normale Funktion, die `ask(seat, frage)` aufruft. Fehlt die Antwort, setzt die Engine den Zustand auf den Anfang der Einheit zurück und speichert die offene Frage. Kommt die Antwort, läuft die Einheit mit allen bisherigen Antworten noch einmal. Weil der Zufall im Zustand steckt, ist das deterministisch. Vorteil: Forge-Effekte lassen sich fast zeilengleich aus Forges Java-Code übertragen (dort sind Entscheidungen blockierende Aufrufe), und der Zustand bleibt trotzdem serialisierbar.
- **Kein `Math.random` im Kern.** Ein Test prüft das.

### 2.2 Regeln

Jede Regelentscheidung im Code nennt die Regelnummer (`// 704.5a`). Die Regeln liegen in `docs/rules/MagicCompRules-20261106.txt`.

- **Zugstruktur und Priorität** (117, 500–514): Priorität nach Spielerreihenfolge, Stapel verrechnet erst, wenn alle nacheinander gepasst haben (117.4). Kein Priorität im Enttapp- und meist nicht im Aufräumsegment (117.3a, 514.3).
- **Auslöser** (603): Ereignisse aller Spieler laufen über einen Bus. Ausgelöste Fähigkeiten werden gesammelt und, bevor ein Spieler Priorität bekommt, in APNAP-Reihenfolge auf den Stapel gelegt (603.3b). Hat ein Spieler mehrere, wählt er die Reihenfolge (abschaltbar: „automatisch ordnen“). Leaves-the-battlefield-Auslöser schauen zurück (603.10) über LKI.
- **Zustandsbasierte Aktionen** (704): alle gleichzeitig, wiederholt bis nichts mehr passiert, danach Auslöser.
- **Ersetzung/Verhinderung** (614–616): Jedes ersetzbare Ereignis (Zonenwechsel, Schaden, Ziehen, Spielsteine, Marken, Lebensgewinn …) läuft durch `replace()`. Bei mehreren wählt der betroffene Spieler bzw. Beherrscher die Reihenfolge (616.1), jede Ersetzung höchstens einmal pro Ereignis (614.5).
- **Layer** (613): Kopie, Kontrolle, Text, Typ, Farbe, Fähigkeiten, Stärke/Widerstand (7a–7d), innerhalb eines Layers nach Zeitstempel. Abhängigkeiten (613.8) zuerst für die bekannten Fälle (z. B. Typ ändern vor „alle Kreaturen …“), allgemein später. Die aktiven statischen Fähigkeiten werden in rein lesenden Abschnitten (Aktionen anbieten, SBA prüfen, Kosten, Ziele) einmal berechnet.
- **Ziele** (115): Kandidaten sind alle Spieler und Objekte am Tisch, gefiltert nach Forge-`ValidTgts`. Hexproof, Shroud, Protection (702.16) und Ward (702.21, als Auslöser) werden beachtet. Ziele werden beim Verrechnen erneut geprüft (608.2b).
- **Kampf**: Angriff auf Spieler, Planeswalker und Kampfkarten, verschiedene Gegner gleichzeitig (802). Jeder verteidigende Spieler blockt für sich. Eigenes Erstschlag-Schadenssegment (510.4). Schadensverteilung nach aktuellen Regeln (510.1).
- **Commander** (903): Kommandozone, Steuer (903.8), Commanderschaden (903.10a, 704.6c), Ersatz bei Hand/Bibliothek (903.9b), SBA bei Friedhof/Exil (903.9a), Farbidentität.
- **Mehrspieler** (800 ff.): Wer ausscheidet, nimmt seine Objekte mit, fremde Objekte unter seiner Kontrolle werden exiliert, Effekte, die ihm Kontrolle geben, enden (800.4a). Hatte er Priorität, geht sie weiter.

### 2.3 Bedienung

- **Stapel sichtbar**, mit Quelle, Beherrscher und Zielen (seit M6 als Namen; Pfeile später).
- **Priorität**: Jeder Spieler bekommt sie und kann im Zug anderer Spontanzauber wirken, neutralisieren und Fähigkeiten aktivieren.
- **Auto-Pass**: Die Engine weiß pro Spieler, ob er gerade etwas Sinnvolles tun kann (wirkbare Karte mit verfügbarem Mana, aktivierbare Fähigkeit). Wenn nicht, passt sie für ihn. Einstellungen pro Spieler im Zustand: Stopps pro Segment (Voreinstellung wie in Arena: eigene Hauptphasen, gegnerischer Zauber auf dem Stapel, Blocker deklarieren, gegnerisches Endsegment wenn Spontanzauber vorhanden) und „Volle Kontrolle“. Weil der Gastgeber das entscheidet, kostet ein Pass keine Netzwerkrunde.
- **Zielwahl**: im Dialog stehen genau die gültigen Spieler und Objekte, vorbelegt mit dem Vorschlag der Engine (schädliche Effekte auf Gegner). Jeder Entscheidungsdialog startet mit der Standardantwort, Bestätigen allein ist also immer gültig.
- **Kein Rückgängig** (wie Arena). Ein Zauber oder eine Fähigkeit lässt sich abbrechen, solange Ziele und Kosten noch gewählt werden.
- **Bezahlen**: Die Engine tappt automatisch (vorhandener `autoTapPlan`, erweitert auf Forge-Manafähigkeiten). Im Bezahldialog kann man Quellen selbst antippen.
- **Solo-Modus** („Goldfish“) wird ein Tisch mit Platzhalter-Gegnern, die keine Züge haben. Damit gibt es nur noch einen Spielablauf.

### 2.4 Netzwerk

- Ein Gerät hält den Zustand (Gastgeber). Später kann das ein Node-Server sein: Der Kern hat keine Browser-Abhängigkeit.
- Clients schicken Aktionen, der Gastgeber prüft den Platz, führt aus und schickt jedem Gerät `view(state, seat)`.
- **Verdeckte Informationen**: Fremde Hände und alle Bibliotheken erscheinen nur als Anzahl, verdeckte Karten (Morph, Foretell) als Rückseite. Weil ein Objekt bei jedem Zonenwechsel eine neue ID bekommt (400.7), verrät eine ID nicht, welche Handkarte gerade gespielt wurde.
- Transportschicht mit drei Funktionen (`send`, `onMessage`, `close`). PeerJS jetzt, WebSocket später. Für Tests gibt es einen Transport im Speicher.

### 2.5 Bots

- Ein Bot ist ein Spieler, der Fragen aus seiner `view` beantwortet. Er sieht nicht mehr als ein Mensch.
- **Leicht**: legale, einfache Züge (Land, Wirken nach Manawert, Angriff ohne Risiko), antwortet nie auf den Stapel.
- **Mittel**: heutige Faustregeln plus Removal und Kampftricks mit Spontanzauber-Timing (Ende des gegnerischen Zuges, Blocker-Segment).
- **Schwer**: schätzt Bedrohungen am Tisch (Board-Wert, Commander, Siegkarten), neutralisiert gezielt, entfernt im richtigen Moment, verteilt Angriffe und hält Mana offen.
- Forges KI-Hinweise (`AILogic$`, `AI:RemoveDeck`, `AIPreference`, 2066 bzw. 4624 Vorkommen) fließen in die Bewertung ein.

## 3. Forge-Kartenskripte

### 3.1 Format (gemessen)

- 34 482 Skripte (ohne Forges „rebalanced“-Alchemy-Ordner), 864 Spielstein-Skripte.
- Zeilenarten: `A:` Zauber/aktivierte Fähigkeit, `T:` Auslöser, `S:` statische Fähigkeit, `R:` Ersetzung, `K:` Schlüsselwort, `SVar:` Unterfähigkeiten und Zahlen, dazu Name, Kosten, Typen, P/T.
- Bausteine: 199 Effekt-Typen (`SP$/AB$/DB$ Draw` …), 187 Auslöser-Modi, 82 statische Modi, 34 Ersetzungs-Ereignisse, 222 Schlüsselwörter. In Commander-legalen Karten kommen davon 688 vor.
- Dazu kleine Sprachen, die der Interpreter verstehen muss: `ValidTgts$ Creature.OppCtrl+nonLand` (Filter), `Defined$ Remembered` (Bezüge), `Count$Valid Goblin.YouCtrl` (Zahlen), `Cost$ 2 R T Sac<1/Creature>` (Kosten).
- Scryfall kennt 32 735 Commander-legale Karten. 32 davon haben kein Forge-Skript (Alchemy-Karten und ganz neue Karten).

Gierig sortiert (jeweils der Baustein, der die meisten Karten freischaltet) brauchen die Top 1000 nach EDHREC-Rang rund 100 Bausteine für 85 % und 200 für 98 %. Das ist eine Obergrenze: Innerhalb eines Bausteins müssen auch dessen Parameter und Filter unterstützt sein.

### 3.2 Import und Auslieferung

- `tools/forge-import.mjs` holt per Sparse-Checkout nur `res/cardsfolder` und `res/tokenscripts` aus Forge (oder liest einen vorhandenen Checkout), entfernt Zeilen, die die Engine nicht braucht (`Oracle:`, `DeckHints:` usw., Oracle-Text kommt von Scryfall), behält KI-Hinweise und schreibt:
  - `web/forge/cards.txt` (alle Skripte, ca. 18,6 MB roh, 3,7 MB gzip),
  - `web/forge/tokens.txt`,
  - `web/forge/VERSION` (Forge-Commit und Datum).
  Läuft bei neuen Sets einfach noch einmal. Ein Test prüft, dass jedes Skript ohne Fehler geparst wird.
- **Mitliefern statt bei Bedarf laden.** Begründung:
  - *APK*: Die Datei liegt in den Assets und wird von der APK (ZIP) komprimiert, das kostet etwa 3,7 MB mehr. Dafür läuft jedes Spiel offline, und Engine und Skripte passen immer zusammen (dieselbe Version, gemeinsam getestet).
  - *Browser*: GitHub Pages liefert die Datei gzip-komprimiert (3,7 MB) beim ersten Spielstart, danach aus dem HTTP-Cache. Kartendaten kommen ohnehin von Scryfall, der Browser braucht also beim ersten Mal Internet.
  - Laden zur Laufzeit von raw.githubusercontent.com wäre kleiner, aber die Skripte könnten sich ändern, ohne dass die Engine es weiß, und offline ginge nichts.
  - Aufteilen in viele kleine Dateien bringt wenig: Ein 100-Karten-Deck trifft bei 256 Teilen etwa 83 davon.
- Die Engine liest `cards.txt` einmal, baut ein Verzeichnis Name → Textblock und parst ein Skript erst, wenn eine Karte gebraucht wird.
- Spieldaten (Typen, Kosten, P/T, Fähigkeiten) kommen aus dem Forge-Skript, Bilder, Legalität, Farbidentität und EDHREC-Rang von Scryfall.

### 3.3 Interpreter

- `forge/parse.js`: Skript → Struktur (Fähigkeiten mit verketteten `SubAbility$`, SVars, Auslöser, Statics, Ersetzungen, Schlüsselwörter, Rückseiten über `ALTERNATE`).
- `forge/valid.js`, `defined.js`, `count.js`, `cost.js`: die kleinen Sprachen.
- `forge/effects/*.js`: ein Modul pro Effekt-Typ, übertragen aus Forges `*Effect.java`.
- `forge/registry.js`: Jeder umgesetzte Baustein meldet sich mit den Parametern an, die er versteht. **Eine Karte gilt als voll ausführbar, wenn jeder Baustein und jeder Parameter ihres Skripts bekannt ist.** Unbekannte Parameter zählen als fehlend. So misst die Abdeckung ehrlich.
- Reihenfolge der Umsetzung: erst alles, was die Karten in `web/decks/` brauchen, dann nach dem gierigen Verfahren über den EDHREC-Rang.

### 3.4 Rückfallebenen

Pro Karte:
1. Forge-Skript voll unterstützt → Forge.
2. Sonst Forge mit „von Hand ausführen“ nur für die Effektknoten, denen ein Baustein oder Parameter fehlt. Der Spieler erledigt sie mit den Werkzeugen (Karte bewegen, Marken, Leben, Spielsteine) und tippt „Erledigt“; kennt die Engine den Effekt, kann er ihn „automatisch versuchen“ lassen. Bots nehmen den Versuch oder überspringen. Eine Runde bleibt nie hängen.
3. Kann die Engine eine Karte gar nicht wirken (unbekannte Ziele oder Kosten, kein Forge-Skript), wird sie „von Hand gewirkt“: Die Engine zahlt Mana und Tappen, der Spieler den Rest und den Effekt.

Verworfen (M8): ein Adapter für den alten Oracle-Parser als Stufe dazwischen. Dessen „versteht die Karte“ zählt auch Schritte, die im Goldfish nichts taten, und er wäre ein zweites Regelmodell neben Forge (Stapel, Ersetzung, Layer). Die Arbeit geht stattdessen in Forge-Bausteine (M9 ff.).

### 3.5 Abdeckung messen

`tools/coverage.mjs` (Nachfolger des jetzigen) nimmt Scryfall-Bulk-Daten und `web/forge/cards.txt` und meldet:
- Anteil voll ausführbarer Karten (gesamt, Top 100/1000/5000, Decks in `web/decks/`), getrennt nach Forge, Oracle-Parser und kombiniert,
- fehlende Forge-Bausteine nach Häufigkeit und nach „schaltet N Karten frei“.

## 4. Meilensteine

Jeder Meilenstein endet mit grünem CI, laufender APK und Browser-Version, aktualisierten `README.md`, `CLAUDE.md` und `docs/ROADMAP.md` und einer kurzen Meldung an dich.

**M0 Grundlagen** – `CLAUDE.md`, `docs/ROADMAP.md`, `LICENSE` (GPL-3.0), Regeln in `docs/rules/`, README: Forge als Quelle, Lizenz.
*Prüfbar:* Dateien vorhanden, CI grün.

**M1 Mitgelieferte Decks**
- `web/decks/*.txt` und `web/decks/index.json`. Fünf abwechslungsreiche Beispieldecks (z. B. Goblins/Aggro, Simic-Rampe, Dimir-Kontrolle mit Neutralisieren, Orzhov-Aristokraten, Boros-Ausrüstung).
- In der Deckliste unter „Mitgeliefert“, nicht löschbar, „Bearbeiten“ legt eine eigene Kopie an, wählbar am Tisch und beim Beitreten. Kartendaten wie bisher beim ersten Spielen von Scryfall.
- `tools/test-cards.mjs` schreibt die Scryfall-Daten der Deckkarten nach `test/data/cards.json`, damit Tests offline laufen.
- README-Abschnitt „Deck hinzufügen“.
*Prüfbar:* Test schlägt fehl bei .txt ohne Index-Eintrag, Eintrag ohne Datei, Deck ohne Commander. Alle Beispieldecks sind nach `validate()` legal.

**M2 Forge-Import und Messung**
- `tools/forge-import.mjs`, `web/forge/`, `web/core/forge/parse.js`, Registry, neues `tools/coverage.mjs`.
*Prüfbar:* Alle 34 482 Skripte parsen fehlerfrei. Coverage-Bericht listet fehlende Bausteine (Startwert Forge: 0 %).

**M3 Neuer Kern: Zustand, Zug, Stapel, Priorität**
- Zustand, `act`/`view`, Entscheidungen per Wiederholung, deterministischer Zufall, Zonen (400.7), Wirken/Aktivieren/Verrechnen, Priorität und Passen, SBA, Mana und Kosten, Ziele inkl. Spieler, Kampf mit Erstschlag-Segment, Commander-Regeln, 800.4a.
- Erste Forge-Bausteine: `Mana`, `Draw`, `DealDamage`, `Destroy`, `ChangeZone` (Grundfälle), `Counter`, `Token`, `Pump`, `GainLife`/`LoseLife`, `Discard`, Evasions-Schlüsselwörter.
*Prüfbar:* Regeltests je Bereich, darunter: Counterspell auf einen Zauber im Zug eines anderen; Lightning Bolt auf einen Spieler; Stapel verrechnet erst nach vier Pässen; Erstschlag tötet vor normalem Schaden; Spieler scheidet aus und seine Objekte verschwinden; fremde Hand nicht in `view`.

**M4 Auslöser, Ersetzung, Layer; Deckkarten vollständig**
- Ereignisbus, APNAP mit Reihenfolgewahl, LKI, Ersetzung/Verhinderung, Layersystem, Forge-Statics (`Continuous`, Kostenänderungen), weitere Bausteine, bis alle Karten in `web/decks/` voll ausführbar sind.
*Prüfbar:* 100 % der Deckkarten über Forge. Tests mit Beispielen aus 613 (z. B. Opalescence + Humility nach Zeitstempel), 616.1, 603.3b.

**M5 Bots und 4-Bot-Simulation**
- Bots Leicht/Mittel/Schwer, `invariants.js` (jedes Objekt in genau einer Zone, Priorität nur bei legalem Zustand, Kartenanzahl erhalten, keine Objekte ausgeschiedener Spieler, Manapool leer zwischen Segmenten, keine verdeckten Infos in Sichten …).
- Simulationstest: 4 Bots mit den Decks aus `web/decks/`, mehrere feste Seeds, jede Aktion mit Invariantenprüfung.
*Prüfbar:* Alle Partien enden mit Sieger, kein Absturz, kein Invariantenbruch, keine manuelle Frage bei abgedeckten Karten. Laufzeit im CI unter ca. 2 Minuten.

**M6 Spieloberfläche wie Arena**
- Neue `board.js` auf `view`: vier Spielerbereiche, Stapel, Prioritätsanzeige, Auto-Pass, „Volle Kontrolle“, Stopps pro Segment, Zielwahl auf Spieler und Objekte, Bezahldialog mit Überschreiben, Solo-Modus als Tisch. Alte Engine wird entfernt.
- Playwright-Test im CI: Browser, 1 Mensch + 3 Bots, der Test spielt den Menschen über die Oberfläche bis Spielende.
*Prüfbar:* Playwright-Test grün; APK baut. **Mit M3–M6 ist der erste große Engine-Meilenstein erreicht.**
*Umgesetzt:* `web/board.js` zeichnet nur aus `view(state, seat)` und schickt Aktionen über `send(action)`; dasselbe Spielfeld dient lokal, für Zuschauer (nur Bots) und für WLAN-Gäste. `web/app.js` hält den Zustand (`localStorage['mdt.core']`), lässt Bots ziehen (unsichtbare Pässe ohne Wartezeit) und schickt WLAN-Gästen ihre Sicht. Die Forge-Skripte lädt der Browser beim ersten Spiel (`fetch('forge/cards.txt')`).

**M7 Netzwerk auf neuem Kern**
- Gastgeber führt den Zustand, Aktionen als Nachrichten, Sichten pro Gerät, austauschbarer Transport, Wiederverbinden.
*Prüfbar:* Test mit zwei Transporten im Speicher: Ein Client sieht nie fremde Handkarten oder Bibliotheken, Aktionen fremder Plätze werden abgelehnt.

**M8 Rückfallebenen**
- „Von Hand ausführen“ pro Effektknoten, von Hand wirken und aktivieren, Werkzeuge.
*Prüfbar:* Karte mit unbekanntem Baustein ergibt eine manuelle Frage statt eines Absturzes (`test/core-manual.test.js`).
*Umgesetzt:* `web/core/manual.js` (Werkzeuge, Prüfung, Frage), Lücken pro Karte aus `db.js` (`gaps`), Knoten-Lücken in `forge/ability.js` (`execute`), Angebote in `game.js` (`manualCast`, `manualActivatable`), Dialog und Werkzeuge in `board.js`. Oracle-Adapter verworfen (3.4).

**M9 ff. Abdeckung ausbauen** – in Paketen nach EDHREC-Rang, jeweils mit Zielwert, z. B. Top 1000 ≥ 90 %, Top 5000 ≥ 80 %, danach alle Commander-legalen Karten. Jedes Paket enthält Kartentests für die freigeschalteten Bausteine.

## 5. Werkzeuge und Abhängigkeiten

- **Kein Build-Schritt, keine neue Laufzeit-Abhängigkeit.** Der Kern ist reines ES-Modul-JavaScript und läuft unverändert im Browser, in der APK und in Node (Tests, später Server).
- **Playwright** als Entwicklungsabhängigkeit für den Browser-Test (M6). Lohnt sich, weil die Anforderung „funktioniert mit einem menschlichen Spieler im Browser“ sonst nicht automatisch prüfbar ist.
- **Scryfall-Bulk-Daten** nur in Werkzeugen (Abdeckung, Testdaten), nie in der App.
- Forges Java-Code wird bei Bedarf als Referenz geholt, nicht eingecheckt.
- Netzwerk dieser Sitzung: Für `magic.wizards.com`, `media.wizards.com` und `data.scryfall.io` habe ich die Umgebung „magic-deck-tester“ erweitert. Die Regeln sind damit erreichbar.

## 6. Risiken

| Risiko | Gegenmaßnahme |
|---|---|
| Umfang: Forge hat 688 Bausteine mit vielen Parametern, dahinter steckt sehr viel Java-Code. „Jede legale Karte spielbar“ dauert viele Sitzungen. | Registry misst ehrlich, Reihenfolge nach Nutzen, Rückfallebenen halten jede Partie am Laufen. |
| Bedeutung von Forge-Parametern steht oft nur im Java-Code; Fehlinterpretation führt zu falschen Effekten. | Java als Referenz, Kartentests mit erwarteten Ergebnissen, Abgleich mit dem Oracle-Text. |
| Layer-Abhängigkeiten (613.8), Kopien, Kontrollwechsel, verdeckte Karten sind fehleranfällig. | Erst Zeitstempel-Reihenfolge, dann Abhängigkeiten für bekannte Fälle; Tests mit Regelbeispielen. |
| Leistung auf Handys: 4 Spieler, viele Prioritätswechsel, Layer-Berechnung, Zustandskopien bei Entscheidungen. | Zwischenspeicher pro Zustandsversion, Auto-Pass im Kern, Laufzeit in der Simulation messen. |
| Wiederholung mit Antworten setzt Determinismus voraus. | Zufall nur über `rng.js`, Test gegen `Math.random`/`Date` im Kern. |
| Informationslecks in Sichten. | Neue IDs bei Zonenwechsel (400.7), Invariante „keine verdeckten Infos in `view`“. |
| Größe: APK etwa +3,7 MB, Browser lädt beim ersten Spiel 3,7 MB. | Bewusst in Kauf genommen für Offline-Spiel und feste Versionen (3.2). |
| Namensunterschiede Scryfall ↔ Forge (Split-, DFC-, Alchemy-Karten). | Import baut ein Verzeichnis über alle Seitennamen; Coverage listet Karten ohne Skript. |
| Lizenz: Repo wird GPL-3.0. Preact (MIT), htm (Apache 2.0), PeerJS (MIT) sind verträglich. Die Comprehensive Rules sind Material von Wizards und liegen nur in `docs/`, nicht in der App. | Hinweis zur Fan Content Policy bleibt, Forge wird im README genannt. |
| PeerJS braucht zum Finden der Geräte weiter Internet. | Transport austauschbar; eigener Server später möglich. |
