# Magic Deck Tester

Android-App zum Testen von **Commander-Decks**: Deckliste hochladen und Zug für Zug regelgetreu durchspielen, allein („Goldfishing“), gegen Bots oder mit Mitspielern im selben WLAN. Die App fragt Auslöser ab, statt dass du sie vergisst.

Beispiel: Du beginnst deinen Zug mit einem getappten **Mana Vault**. Er enttappt nicht im Enttappsegment. Im Versorgungssegment kommt die Frage „{4} zahlen, um Mana Vault zu enttappen?“. Zahlst du nicht, verursacht er im Ziehsegment 1 Schaden bei dir.

Kartendaten und Bilder kommen von der kostenlosen [Scryfall-API](https://scryfall.com/docs/api).

## Installation

- **Android:** APK aus den [Releases](../../releases) laden und installieren („Installation aus unbekannten Quellen“ erlauben).
- **Browser (PC):** https://justzerberus.github.io/magic-deck-tester/. Läuft ohne Installation, Decks werden im Browser gespeichert.

## Benutzung

Unter **Mitgeliefert** stehen fünf Beispieldecks (Goblins, Landfall-Rampe, Neutralisieren, Aristokraten, Ausrüstung). Sie sind auf jedem Gerät da und nicht löschbar. **Bearbeiten** legt eine eigene Kopie an, das Original bleibt unverändert.

1. **Neues Deck** → Deckliste einfügen oder als `.txt` hochladen → **Karten laden & Deck prüfen**.
   Unterstützt Exporte aus Moxfield, Archidekt, ManaBox, MTGA und einfache Listen (`1 Sol Ring` je Zeile).
   Der Commander wird aus dem Abschnitt `Commander` (auch `Commander (1)`), aus `*CMDR*`, `[Commander]` oder als einzelne Karte im letzten Absatz (MTGO-Format) erkannt. Sonst wählst du ihn aus. Ohne Commander startet kein Spiel.
   Der Commander beginnt immer in der Kommandozone, nie in der Bibliothek.
2. Die App prüft die Commander-Regeln: 100 Karten, Singleton, Farbidentität, Bannliste, ob der Commander zulässig ist und Partner.
3. **Spielen**: Mulligan (London; im Mehrspieler ist der erste gratis), dann führt die App durch die Segmente.
   - **Weiter** geht zum nächsten Segment. **⚔ Kampf** und **Zugende ⏭** springen vorwärts und halten bei jeder Frage an.
   - Es gibt keine Gegner, die antworten. Deshalb verrechnet die App Zaubersprüche und Auslöser sofort, ohne Klick auf den Stapel. Was ein Auslöser getan hat, zeigt eine kurze Meldung (⚡) und das Protokoll.
   - Karte antippen: wirken, Land spielen, Mana erzeugen, Fähigkeiten aktivieren, Marken setzen, Zonen wechseln.
   - **Bezahlen:** Beim Wirken öffnet sich ein Dialog mit den Kosten (nach Reduktionen und Commander-Steuer) und deinen ungetappten Manaquellen. Tippe die Quellen an, die du tappen willst, oder lass die App den Rest tappen. „Abbrechen“ enttappt wieder.
   - Am PC zeigt die App die Karte unter dem Mauszeiger groß am rechten Rand.
   - Karten in Hand und Schlachtfeld lassen sich per Ziehen (oder ◀ ▶ im Kartenmenü) umsortieren. Angreifer bleiben oben, Länder unten.
   - Beim Angriff wählst du oben einen Gegner und tippst die Kreaturen an, die ihn angreifen. Verschiedene Kreaturen können verschiedene Gegner angreifen.
   - **↶** macht jede Aktion rückgängig. Der Spielstand wird automatisch gespeichert.

## Mehrspieler: Bots und Mitspieler im WLAN

Auf der Deckliste öffnest du **Mehrspieler-Tisch**:

- 2–6 Plätze. Für jeden Platz wählst du ein Deck aus deinen eigenen oder den mitgelieferten Decks.
- Platz 1 bist du. Stellst du ihn auf „Bot 1“, spielen nur Bots und du schaust zu.
- Jeder andere Platz ist ein **Bot** oder ein **Mitspieler (WLAN)**.

**Bots** spielen ihr Deck selbst:

- Sie spielen ein Land, wirken die teuersten Karten, die sie bezahlen können, rüsten aus und nutzen Planeswalker.
- Sie greifen den Gegner mit den wenigsten Leben an, wenn kein Blocker ihre Kreatur gefahrlos töten kann.
- Sie blocken, um zu überleben oder einen guten Tausch zu machen. Chump-Blocks gibt es nur, wenn es tödlich würde.
- Fragen beantworten sie mit Faustregeln. „Manuell ausführen“ überspringen sie.
- Unten steuerst du das Tempo der Bots (langsam bis sofort) oder hältst sie mit ⏸ an.

**Board ansehen:** Tippe oben auf einen Spieler, dann siehst du sein Spielfeld, seinen Friedhof und sein Exil. Seine Hand bleibt verdeckt, außer es spielen nur Bots. „◀ Dein Spielfeld“ bringt dich zurück. Neben jedem Namen stehen Leben, Gift, Commanderschaden und Handkarten (✋), ▶ markiert den Spieler am Zug. Darunter zeigt eine Zeile, was er gerade macht.

**Interaktion am Tisch:**

- Greift dich jemand an, wählst du Blocker: erst den Angreifer antippen, dann deine Kreaturen. Es gelten Flugfähigkeit/Reichweite, Bedrohlich, Erstschlag und Doppelschlag, Trampelschaden, Todesberührung und Lebensverknüpfung.
- Gezieltes Entfernen („Destroy/Exile target creature“, „Return target … to its owner's hand“, Tappen, Schaden an einer Kreatur) zeigt die passenden bleibenden Karten aller Gegner zur Auswahl. Fluchsicher und Verhüllt sind ausgenommen.
- „Each/Target opponent discards, sacrifices, mills“: Die Gegner wählen selbst.
- Massenvernichtung und „damage to each creature“ treffen alle Spieler.
- Leben, Gift, Commanderschaden (21 = verloren) und „you win the game“ gelten für die echten Spieler. Wer als Letzter übrig ist, gewinnt.

**Mitspieler im selben WLAN:**

1. Der Gastgeber stellt Plätze auf „Mitspieler (WLAN)“, trägt seinen Namen ein und tippt auf **Raum öffnen**. Die App zeigt einen fünfstelligen Raumcode.
2. Jeder Mitspieler öffnet die App (Android oder Browser), wählt unter **Einem Tisch im WLAN beitreten** seinen Namen und sein eigenes Deck, gibt den Code ein und tippt auf **Beitreten**.
3. Sind alle da, tippt der Gastgeber auf **Spiel starten**. Freie Plätze übernimmt ein Bot.

Das Gerät des Gastgebers rechnet das ganze Spiel (Regeln und Bots). Die anderen Geräte schicken ihre Aktionen und bekommen den Spielstand zurück. Die Kartendaten bringt jeder Mitspieler mit, Scryfall wird dafür nicht gebraucht. Verliert ein Gerät die Verbindung, spielt ein Bot den Platz weiter. Tritt der Spieler mit demselben Namen wieder bei, übernimmt er seinen Platz zurück.

Technik und Grenzen: Die Verbindung läuft über WebRTC ([PeerJS](https://peerjs.com)). Zum **Finden** der Geräte ist kurz der öffentliche PeerJS-Vermittlungsserver nötig, also Internet. Die Spieldaten fließen danach direkt zwischen den Geräten im WLAN. Ein reines Offline-WLAN ohne Internet funktioniert nicht. Wer einen eigenen PeerJS-Server betreibt, trägt ihn im Browser unter `localStorage['mdt.peer']` ein (z. B. `{"host":"192.168.0.10","port":9000,"path":"/"}`). Im Mehrspieler gibt es kein ↶ Rückgängig.

## Was die Regel-Engine kann

- Zugstruktur mit allen Segmenten. Der Manapool leert sich nach jedem Segment. Im 1-gegen-1 zieht der Startspieler in Zug 1 nicht.
- Ein Land pro Zug, plus Effekte wie „play an additional land“. Hexerei-Timing für alles außer Spontanzaubern und Aufblitzen.
- Manakosten inklusive Hybrid-, Phyrexia- und X-Kosten. Commander-Steuer. Kostenreduktionen und -erhöhungen wie Ruby Medallion („Red spells you cast cost {1} less“) oder Thalia. Für unbekannte Kostenänderungen (Affinität, Konvokation) gibt es im Bezahldialog „Kosten anpassen“.
- Statische Effekte: Anthems und Lords („Other Goblin creatures you control get +1/+1 and have haste“), Ausrüstungen und Auren („Equipped/Enchanted creature gets …“) mit Stärke, Widerstand und Schlüsselwörtern. Auren werden beim Eintreten angelegt und gehen ohne verzauberte Kreatur auf den Friedhof.
- Manafähigkeiten aus dem Oracle-Text: Standardländer, „any color“, „commander's color identity“, Signets, Schätze und mehr.
- Zaubersprüche, ausgelöste und aktivierte Fähigkeiten, Loyalitätsfähigkeiten (eine pro Zug), Ausrüsten, Umwandeln und Rückblende.
- Auslöser: Versorgung, Ziehen, Hauptphase, Kampf, Endsegment, ETB, Landfall, Angriff („enters or attacks“), Stirbt, „put into a graveyard from the battlefield“, Opfern, Abwerfen, Spielsteine erzeugen, Wirken, Kampfschaden, Ziehen und Lebensgewinn, mit „intervening if“-Bedingungen.
- „Doesn't untap“ und „You may choose not to untap“. Getappt ins Spiel kommende Länder, auch Shocklands, Checklands, Fastlands, Slowlands, Bondlands und Thriving-Länder.
- Zustandsbasierte Aktionen: 0 Leben, 10 Gift, Ziehen aus leerer Bibliothek, Legendenregel, Toughness 0, Planeswalker mit 0 Loyalität, Spielsteine außerhalb des Schlachtfelds.
- Commander zurück in die Kommandozone (Abfrage): bei Hand/Bibliothek als Ersatz (903.9b), bei Friedhof/Exil danach (903.9a), damit „dies“-Auslöser auslösen. Commander-Schaden, Handkartenlimit.
- Kampf gegen 1–5 Gegner mit je 40 Leben: Eile, Einsatzverzögerung, Wachsamkeit, Verteidiger, Erstschlag/Doppelschlag, Lebensverknüpfung und Infizieren.

Karteneffekte laufen automatisch und in der Reihenfolge des Kartentexts. Wo du etwas auswählen musst, fragt die App nach der Auswahl und führt den Rest selbst aus. Beispiele:

- „Draw two cards, then discard two cards“: erst ziehen, dann wählst du die Karten zum Abwerfen. Bei „Discard …, then draw …“ und bei Zusatzkosten („As an additional cost …, discard two cards“) ist es umgekehrt.
- Karten ziehen, Leben gewinnen und verlieren, Schaden an Gegnern („any target“ → Gegner wählen), Spielsteine (auch mit Fähigkeiten in Anführungszeichen), Hellsicht, Überwachen, Mahlen, Wucherung, Bibliothek durchsuchen, Mana.
- Zählungen wie „for each opponent“ oder „where X is the number of Goblins you control“ (Krenko) und „that many“ / „that much“: Jaws erzeugt so viele Blood-Spielsteine, wie er Kampfschaden verursacht hat.
- Spielsteine „that are tapped and attacking“ greifen denselben Gegner an und machen Kampfschaden.
- Opfern, Abwerfen (auch zufällig oder die ganze Hand), Karten aus dem Friedhof zurückholen, Kopien als Spielstein, Enttappen, +1/+1-Marken, Pumps bis Zugende auf eine eigene Kreatur.
- Modale Zauber („Choose one — •…“): du tippst den Modus an.
- „You may … If you do …“ und „You may pay … If you do …“.
- Massenvernichtung („Destroy all creatures“), Unzerstörbare bleiben liegen.
- Effekte, die nur Gegner betreffen (gezieltes Zerstören, Neutralisieren, „each opponent discards“), haben im Solo-Spiel keine Wirkung. Die App meldet das mit ⓘ. Am Mehrspieler-Tisch wirken Entfernen, Abwerfen, Opfern, Mahlen und Massenvernichtung auf die anderen Spieler.
- Karten merken sich, was sie exiliert haben: Chrome Mox tappt danach für die Farben der exilierten Karte, Mox Diamond fragt nach dem abzuwerfenden Land.
- Gewählte Farben und Kreaturtypen („As ~ enters, choose …“), Manaquellen wie Exotic Orchard, Nykthos (Hingabe), Utopia Sprawl, Chromatic Lantern und Urza's Saga (Kapitel, verliehene Fähigkeiten).
- Ersetzungseffekte: Doubling Season, Hardened Scales, Panharmonicon, Laboratory Maniac. Schaden an Gegnern mit Ojer Axonil, Torbran, Angrath's Marauders, Fiery Emancipation (bei mehreren wählt der Gegner die für ihn günstigste Reihenfolge).
- Gleiche Spielsteine liegen als ein Stapel mit Anzahl (×12) auf dem Feld. Antippen wirkt auf einen davon.
- Impulse-Draw (Jeska's Will, „Exile the top card … you may play it this turn“), Spielen von oben (Bolas's Citadel, Mystic Forge), Länder aus dem Friedhof (Crucible), Klone (Clone, Spark Double), Animate Dead, verzögerte Auslöser (Pacts, „at the beginning of the next end step“), Kicker, Channel, Kaskade, Discover.
Was die App nicht versteht, zeigt sie als **„manuell ausführen“** mit dem Kartentext an. Du erledigst es mit den Werkzeugen (Karten bewegen, Marken, Menü) und tippst auf **Erledigt**.

### Grenzen

Eine vollständige Regel-Engine für alle über 32.000 Commander-legalen Karten gibt es hier noch nicht. Gemessen an den 5000 meistgespielten Commander-Karten (EDHREC-Rang bei Scryfall) laufen derzeit rund 58 % aller Karten komplett ohne Handarbeit, bei den Top 100 alle und bei den Top 1000 rund 81 %. `node tools/coverage.mjs` misst das nach (lädt einmal die Scryfall-Bulk-Daten) und zeigt auch den Stand der neuen Engine mit Forge-Skripten. Bekannte Vereinfachungen:

- Im Solo-Spiel sind Gegner „Goldfische“: keine Gegnerzüge, keine Blocker, keine Antworten. Echte Gegner gibt es am Mehrspieler-Tisch.
- Am Tisch handelst du nur in deinem eigenen Zug oder wenn du gefragt wirst (Blocker, Abwerfen …). Spontanzauber im Zug eines anderen und Neutralisieren gibt es nicht. Zaubersprüche verrechnen sich sofort.
- Bots sind einfache Faustregel-Spieler und keine starken Gegner.
- Statische Effekte mit „as long as …“ rechnet die App nicht. Dafür gibt es „Bis Zugende ±1/±1“ und Marken.
- Annahmen für Gegner: 5 Handkarten (Jeska's Will), Exotic Orchard und ähnliche Länder geben jede Farbe.
- Erstschlag- und normaler Kampfschaden passieren in einem Schritt.
- Gleichzeitige Auslöser werden in Schlachtfeld-Reihenfolge verrechnet. Über eine Karte → „Fähigkeit/Auslöser manuell ausführen“ löst du einen Auslöser von Hand aus.
- Das automatische Tappen von Mana ist „gierig“ und findet in seltenen Fällen keine Lösung. Dann tappst du im Bezahldialog per Hand.

## Deck hinzufügen

Mitgelieferte Decks liegen als Textdatei in `web/decks/`.

1. Deckliste als `.txt` in `web/decks/` speichern, im selben Format wie beim Import (Moxfield, Archidekt, MTGA, „1 Sol Ring“ je Zeile). Der Commander wird wie beim Import erkannt, z. B. über einen Abschnitt `Commander`.
2. Die Datei in `web/decks/index.json` eintragen: `{ "file": "mein-deck.txt", "name": "Anzeigename" }`. Der Browser kann keinen Ordner auflisten, deshalb braucht die App diese Liste.
3. `node tools/test-cards.mjs` lädt die Scryfall-Daten der neuen Karten nach `test/data/cards.json`, damit die Tests offline laufen. Fehlt das, holt die CI die Daten selbst.
4. `npm test` prüft, dass jede Datei im Index steht, jeder Eintrag eine Datei hat und jedes Deck einen Commander hat.

## Entwicklung

Die App ist eine Web-App ohne Build-Schritt (`web/`, Preact + htm), die eine schlanke Android-Hülle (`app/`) per WebView ausliefert. Die Regeln stecken in `web/engine/` (`game.js` ein Spieler, `table.js` der Mehrspieler-Tisch, `bot.js` die Bots), das Netzwerk in `web/lan.js`.

```bash
npm test                      # Regel-Engine (Node 22)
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

**Umbau:** Die App bekommt eine neue Regel-Engine mit gemeinsamem Stapel, Priorität für alle Spieler und Karteneffekten aus Forge-Skripten. Plan und Stand: [`docs/PLAN.md`](docs/PLAN.md), [`docs/ROADMAP.md`](docs/ROADMAP.md). Der neue Regelkern liegt in `web/core/` und läuft bisher nur in den Tests; die App nutzt bis Meilenstein M6 die alte Engine. Stand M5: Alle Karten der mitgelieferten Decks laufen im neuen Kern aus Forge-Skripten, bei den 1000 meistgespielten Commander-Karten sind es 68 %. Bots in drei Stufen (Leicht, Mittel, Schwer) spielen im Test Partien zu viert bis zum Sieg.

## Lizenz und Quellen

- Der Code steht unter der [GNU General Public License v3.0](LICENSE).
- Kartenskripte (ab dem Umbau): [Forge](https://github.com/Card-Forge/forge), Ordner `res/cardsfolder`, ebenfalls GPL-3.0.
- Kartendaten und Bilder: [Scryfall](https://scryfall.com).
- Regeln: [Magic: The Gathering Comprehensive Rules](https://magic.wizards.com/en/rules), Kopie in `docs/rules/`.

---

Magic Deck Tester ist inoffizieller Fan-Content gemäß der Fan Content Policy und nicht von Wizards of the Coast genehmigt oder unterstützt. Teile der verwendeten Materialien sind Eigentum von Wizards of the Coast. © Wizards of the Coast LLC.
