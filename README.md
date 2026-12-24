# Magic Deck Tester

Android-App zum Testen von **Commander-Decks**: Deckliste hochladen und Zug für Zug regelgetreu durchspielen, allein („Goldfishing“), gegen Bots oder mit Mitspielern im selben WLAN. Die Regeln laufen automatisch, du triffst nur die Entscheidungen.

Beispiel: Ein Bot wirkt in deinem Zug **Lightning Bolt** auf deinen Commander. Die App hält an, du antwortest mit **Counterspell**. Der Stapel verrechnet erst, wenn alle Spieler nacheinander gepasst haben.

Kartendaten und Bilder kommen von der kostenlosen [Scryfall-API](https://scryfall.com/docs/api).

## Installation

- **Android:** APK aus den [Releases](../../releases) laden und installieren („Installation aus unbekannten Quellen“ erlauben).
- **Browser (PC):** https://justzerberus.github.io/magic-deck-tester/. Läuft ohne Installation, Decks werden im Browser gespeichert.

## Benutzung

Unter **Mitgeliefert** stehen fünf Beispieldecks (Goblins, Landfall-Rampe, Neutralisieren, Aristokraten, Ausrüstung). Sie sind auf jedem Gerät da und nicht löschbar. **Bearbeiten** legt eine eigene Kopie an, das Original bleibt unverändert.

1. **Neues Deck** → Deckliste einfügen oder als `.txt` hochladen → **Karten laden & Deck prüfen**.
   Unterstützt Exporte aus Moxfield, Archidekt, ManaBox, MTGA und einfache Listen (`1 Sol Ring` je Zeile).
   Der Commander wird aus dem Abschnitt `Commander` (auch `Commander (1)`), aus `*CMDR*`, `[Commander]` oder als einzelne Karte im letzten Absatz (MTGO-Format) erkannt. Sonst wählst du ihn aus. Ohne Commander startet kein Spiel.
2. Die App prüft die Commander-Regeln: 100 Karten, Singleton, Farbidentität, Bannliste, ob der Commander zulässig ist und Partner.
3. **Spielen** startet ein Solo-Spiel gegen Platzhalter-Gegner („Goldfish“): Sie haben keine Karten und keine Züge, entscheiden nichts und lassen sich angreifen. Sind alle besiegt, hast du gewonnen. Die Zahl der Gegner stellst du auf der Deckliste ein.

**Am Spielfeld:**

- Oben stehen die Gegner mit Leben, Gift, Commanderschaden (♛), Handkarten (✋) und Bibliothek (📚), darunter ihre bleibenden Karten. 👑 Monarch, 💍 der Ring, 🎯 Initiative, 🏰 der aktuelle Raum im Dungeon. Unten liegt dein Spielfeld, ganz unten deine Hand. ◆ zeigt, wer Priorität hat, die Zeile unter dem Kopf das letzte Ereignis (antippen: Protokoll).
- In Dialogen ist anfangs nichts markiert (Karten, Spieler, Modi): tippe an, was du willst, dann „Bestätigen“. Nur beim Bezahlen sind die vorgeschlagenen Manaquellen schon markiert; wer die Bezahl-Abfrage nicht will, schaltet sie in den Einstellungen ab. Optionale Auslöser mit Ziel („du darfst … Ziel …“): kein Ziel wählen heißt verzichten.
- Karten, die du jetzt spielen kannst, sind markiert. Karten, die du aus dem Exil spielen darfst (z. B. mit The Temporal Anchor verbannt), stehen neben deinem Namen unter „aus dem Exil:“ und tragen ▶ mit der Quelle. Antippen zeigt die Karte und was du mit ihr tun kannst: Land spielen, wirken, Fähigkeit aktivieren, aussetzen, Mana erzeugen.
- Die Regeln laufen automatisch: Segmente, Auslöser, zustandsbasierte Aktionen, Kampfschaden. Die App fragt nur, wenn du etwas entscheiden musst: Ziele (Spieler und Karten), Modi, X, Reihenfolge eigener Auslöser, „may“, Angreifer, Blocker, Schadensverteilung. Jeder Dialog ist mit einem Vorschlag vorbelegt. **Spielfeld ansehen** blendet ihn kurz aus, **Abbrechen** nimmt einen halb gewirkten Zauber zurück.
- **Bezahlen:** Der Dialog zeigt die Kosten und schlägt vor, welche Manaquellen getappt werden. Tippe andere Quellen an, um den Vorschlag zu ändern. Wer das nicht will, schaltet es unter ☰ → Einstellungen ab.
- Oben links steht die Runde (eine Runde = jeder Spieler einmal am Zug). Gleichnamige Karten tragen eine Nummer (#1, #2), Kopien „🪞“ und ihre Quelle, Auren und Ausrüstung liegen hinter der Kreatur, an der sie hängen. Mehrere eigene Auslöser ordnest du durch Antippen (1 = verrechnet zuerst).
- **Weiter** passt die Priorität. Liegt etwas auf dem Stapel, steht dort **Passen**; der Stapel ist mit Beherrscher und Zielen zu sehen.
- **Auto-Pass:** Kannst du nichts tun (oder nur Mana erzeugen), passt die App für dich. Sonst hält sie nur in deiner Hauptphase 1 und 2 an und wenn ein fremder Zauber oder Auslöser auf dem Stapel liegt, auf den du antworten kannst. Unter ☰ → Einstellungen wählst du weitere Stopps (eigener Zug, Gegnerzug); sie werden je Modus gespeichert. **⚡ Auto / ✋ Voll** schaltet „Volle Kontrolle“ um: Dann hältst du bei jeder Priorität an. **🛡 Antworten / ⏩ Durch** legt fest, ob der gegnerische Zug für fremde Zauber und Auslöser anhält; bei „Durch“ läuft er durch, Blocken wird weiter gefragt.
- **Friedhof und Exil** zeigen oben die Anzahl je Kartentyp; Antippen zeigt nur diesen Typ.
- Am PC zeigt die App die Karte unter dem Mauszeiger groß am rechten Rand.
- **Von Hand:** Was die Engine bei einer Karte nicht kann, fragt sie als „von Hand ausführen“ mit dem Kartentext. Du erledigst es mit den Werkzeugen und tippst **Erledigt**: Karte antippen → **Von Hand ändern** (verschieben, tappen, Marken, +1/+1 bis Zugende), ☰ → **Von Hand** (Leben, Karte ziehen, mischen, Spielsteine). Kann die Engine es wenigstens versuchen, steht dort zusätzlich **Automatisch versuchen**. Die Werkzeuge gehen auch sonst, wenn du Priorität hast; alles steht im Protokoll.
- Der Spielstand wird automatisch gespeichert. Ein Rückgängig gibt es nicht (wie in Arena).

## Mehrspieler: Bots und Mitspieler im WLAN

Auf der Deckliste öffnest du **Mehrspieler-Tisch**:

- 2–6 Plätze. Für jeden Platz wählst du ein Deck aus deinen eigenen oder den mitgelieferten Decks.
- Platz 1 bist du. Stellst du ihn auf „Bot 1“, spielen nur Bots und du schaust zu.
- Jeder andere Platz ist ein **Bot** oder ein **Mitspieler (WLAN)**. Für Bots wählst du die Stärke:
  - **Leicht** spielt Länder und die teuersten bezahlbaren Karten, greift nur ohne Risiko an und antwortet nie auf den Stapel.
  - **Mittel** neutralisiert teure Zauber, entfernt Angreifer und nutzt Kampftricks zur passenden Zeit.
  - **Schwer** schätzt die Bedrohung jedes Gegners, neutralisiert und entfernt gezielt, verteilt Angriffe und hält Mana für Neutralisieren offen.
- Bots sehen nur, was ein Spieler auf ihrem Platz sehen dürfte. Unten steuerst du ihr Tempo (langsam bis sofort) oder hältst sie mit ⏸ an.

Alle Spieler haben Priorität: Du kannst im Zug anderer Spontanzauber wirken, neutralisieren und Fähigkeiten aktivieren. Greift dich jemand an, wählst du Blocker (erst den Angreifer antippen, dann deine Kreaturen).

**Mitspieler im selben WLAN:**

1. Der Gastgeber stellt Plätze auf „Mitspieler (WLAN)“, trägt seinen Namen ein und tippt auf **Raum öffnen**. Die App zeigt einen fünfstelligen Raumcode.
2. Jeder Mitspieler öffnet die App (Android oder Browser), wählt unter **Einem Tisch im WLAN beitreten** seinen Namen und sein eigenes Deck, gibt den Code ein und tippt auf **Beitreten**.
3. Sind alle da, tippt der Gastgeber auf **Spiel starten**. Freie Plätze übernimmt ein Bot.

Das Gerät des Gastgebers rechnet das ganze Spiel (Regeln und Bots). Die anderen Geräte schicken ihre Aktionen und bekommen nur ihre eigene Sicht zurück: fremde Handkarten und Bibliotheken sehen sie nicht. Die Kartendaten bringt jeder Mitspieler mit. Verliert ein Gerät die Verbindung, spielt ein Bot (Mittel) den Platz weiter. Tritt der Spieler mit demselben Namen wieder bei, übernimmt er seinen Platz zurück.

Technik und Grenzen: Die Verbindung läuft über WebRTC ([PeerJS](https://peerjs.com)). Zum **Finden** der Geräte ist kurz der öffentliche PeerJS-Vermittlungsserver nötig, also Internet. Die Spieldaten fließen danach direkt zwischen den Geräten im WLAN. Ein reines Offline-WLAN ohne Internet funktioniert nicht. Wer einen eigenen PeerJS-Server betreibt, trägt ihn im Browser unter `localStorage['mdt.peer']` ein (z. B. `{"host":"192.168.0.10","port":9000,"path":"/"}`).

## Was die Regel-Engine kann

Die Karteneffekte kommen aus den Kartenskripten von [Forge](https://github.com/Card-Forge/forge). Ein gemeinsamer Spielzustand für alle Spieler hält Stapel, Priorität und alle Objekte. Regeln nach den Comprehensive Rules, unter anderem:

- Zugstruktur mit allen Segmenten, Priorität für alle Spieler (117), Stapel verrechnet erst, wenn alle nacheinander gepasst haben.
- Wirken und Aktivieren mit Kosten, Zusatzkosten, alternativen Kosten, Kostensenkungen, Commander-Steuer, X, Kicker, Rückblende, Aussetzen.
- Auslöser aller Spieler in APNAP-Reihenfolge (603.3b), Ersetzungseffekte für Zonenwechsel (614), Layersystem für statische Effekte (613), Kopien von Zaubern.
- Kampf gegen mehrere Gegner, Planeswalker und Kampfkarten, Erstschlag als eigenes Segment, Trampelschaden verteilen.
- Commander: Kommandozone, Steuer, Commanderschaden, Rückkehr in die Kommandozone. Mulligan nach London (im Mehrspieler ist der erste gratis), Ausscheiden mit allen Objekten (800.4a).

### Grenzen

Eine vollständige Engine für alle über 32.000 Commander-legalen Karten gibt es noch nicht. Mit Forge-Skripten laufen 100 % der mitgelieferten Decks, alle 1000 meistgespielten Commander-Karten, 99,9 % der 5000 meistgespielten und 96,9 % aller Commander-Karten vollständig (`node tools/coverage.mjs` misst das nach). Bei den anderen gilt:

- Teile einer Fähigkeit, die die Engine nicht kennt, führst du von Hand aus (siehe oben). Bots lassen die Engine versuchen, was sie kann, und überspringen den Rest.
- Karten, deren Ziele oder Kosten die Engine nicht kennt, und Karten ohne Forge-Skript wirkst du „von Hand“: Die App bezahlt Mana und Tappen, Ziele, restliche Kosten und Effekt erledigst du. Bots wirken solche Karten nicht.
- Statische Fähigkeiten und Auslöser mit unbekannten Bausteinen wirken nicht. Das Protokoll weist darauf hin, wenn so eine Karte ins Spiel kommt; die Kartenansicht zeigt unter „Von Hand“, was fehlt.

Was noch fehlt und wann, steht in [`docs/ROADMAP.md`](docs/ROADMAP.md) unter „Bekannte Lücken“.

## Deck hinzufügen

Mitgelieferte Decks liegen als Textdatei in `web/decks/`.

1. Deckliste als `.txt` in `web/decks/` speichern, im selben Format wie beim Import (Moxfield, Archidekt, MTGA, „1 Sol Ring“ je Zeile). Der Commander wird wie beim Import erkannt, z. B. über einen Abschnitt `Commander`.
2. Die Datei in `web/decks/index.json` eintragen: `{ "file": "mein-deck.txt", "name": "Anzeigename" }`. Der Browser kann keinen Ordner auflisten, deshalb braucht die App diese Liste.
3. `node tools/test-cards.mjs` lädt die Scryfall-Daten der neuen Karten nach `test/data/cards.json`, damit die Tests offline laufen. Fehlt das, holt die CI die Daten selbst.
4. `npm test` prüft, dass jede Datei im Index steht, jeder Eintrag eine Datei hat und jedes Deck einen Commander hat.

## Entwicklung

Die App ist eine Web-App ohne Build-Schritt (`web/`, Preact + htm), die eine schlanke Android-Hülle (`app/`) per WebView ausliefert. Die Regeln stecken in `web/core/` (gemeinsamer Spielzustand, Forge-Interpreter, Bots), das Spielfeld in `web/board.js`, das Netzwerk in `web/lan.js`.

```bash
npm test                      # Regel-Engine (Node 22)
npm run test:e2e              # Browser-Test: du + 3 Bots bis Spielende (Playwright mit Chromium nötig)
npm run test:live             # Abgleich mit echten Scryfall-Daten
node tools/coverage.mjs       # Abdeckung: welche Karten automatisch laufen, was fehlt
node tools/forge-import.mjs   # Forge-Kartenskripte neu einlesen (z. B. nach neuen Sets)
python3 -m http.server -d web # im Browser testen: http://localhost:8000
./gradlew assembleDebug       # APK bauen (Android SDK nötig)
```

**Release:** Auf GitHub unter *Actions → Release → Run workflow* eine Version eingeben (z. B. `1.0.0`), oder ein Tag `v*` pushen. Die Action baut die APK und veröffentlicht sie als GitHub-Release.

**Signatur:** Ohne Secrets wird die Release-APK mit einem Debug-Schlüssel signiert, der bei jedem Build neu entsteht. Updates lassen sich dann nur nach Deinstallation einspielen. Für eine feste Signatur:

```bash
keytool -genkeypair -keystore release.jks -alias release -keyalg RSA -keysize 4096 -validity 10000
```

Dann in GitHub unter *Settings → Secrets → Actions* `SIGNING_KEYSTORE_BASE64` (Ausgabe von `base64 -w0 release.jks`) und `SIGNING_PASSWORD` anlegen.

**Umbau:** Plan und Stand der neuen Regel-Engine: [`docs/PLAN.md`](docs/PLAN.md), [`docs/ROADMAP.md`](docs/ROADMAP.md). Stand M8: Die App läuft vollständig auf dem neuen Kern; was er nicht kann, erledigst du von Hand.

## Lizenz und Quellen

- Der Code steht unter der [GNU General Public License v3.0](LICENSE).
- Kartenskripte: [Forge](https://github.com/Card-Forge/forge), Ordner `res/cardsfolder`, ebenfalls GPL-3.0.
- Kartendaten und Bilder: [Scryfall](https://scryfall.com).
- Regeln: [Magic: The Gathering Comprehensive Rules](https://magic.wizards.com/en/rules), Kopie in `docs/rules/`.

---

Magic Deck Tester ist inoffizieller Fan-Content gemäß der Fan Content Policy und nicht von Wizards of the Coast genehmigt oder unterstützt. Teile der verwendeten Materialien sind Eigentum von Wizards of the Coast. © Wizards of the Coast LLC.
