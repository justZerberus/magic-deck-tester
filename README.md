# Magic Deck Tester

Android-App zum Testen von **Commander-Decks** im Solo-Modus („Goldfishing“): Deckliste hochladen und Zug für Zug regelgetreu durchspielen. Die App fragt Auslöser ab, statt dass du sie vergisst.

Beispiel: Du beginnst deinen Zug mit einem getappten **Mana Vault**. Er enttappt nicht im Enttappsegment. Im Versorgungssegment kommt die Frage „{4} zahlen, um Mana Vault zu enttappen?“. Zahlst du nicht, verursacht er im Ziehsegment 1 Schaden bei dir.

Kartendaten und Bilder kommen von der kostenlosen [Scryfall-API](https://scryfall.com/docs/api).

## Installation

- **Android:** APK aus den [Releases](../../releases) laden und installieren („Installation aus unbekannten Quellen“ erlauben).
- **Browser (PC):** https://justzerberus.github.io/magic-deck-tester/. Läuft ohne Installation, Decks werden im Browser gespeichert.

## Benutzung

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
- Effekte, die nur Gegner betreffen (gezieltes Zerstören, Neutralisieren, „each opponent discards“), haben im Solo-Spiel keine Wirkung. Die App meldet das mit ⓘ.
- Karten merken sich, was sie exiliert haben: Chrome Mox tappt danach für die Farben der exilierten Karte, Mox Diamond fragt nach dem abzuwerfenden Land.
- Gewählte Farben und Kreaturtypen („As ~ enters, choose …“), Manaquellen wie Exotic Orchard, Nykthos (Hingabe), Utopia Sprawl, Chromatic Lantern und Urza's Saga (Kapitel, verliehene Fähigkeiten).
- Ersetzungseffekte: Doubling Season, Hardened Scales, Panharmonicon, Laboratory Maniac. Schaden an Gegnern mit Ojer Axonil, Torbran, Angrath's Marauders, Fiery Emancipation (bei mehreren wählt der Gegner die für ihn günstigste Reihenfolge).
- Gleiche Spielsteine liegen als ein Stapel mit Anzahl (×12) auf dem Feld. Antippen wirkt auf einen davon.
- Impulse-Draw (Jeska's Will, „Exile the top card … you may play it this turn“), Spielen von oben (Bolas's Citadel, Mystic Forge), Länder aus dem Friedhof (Crucible), Klone (Clone, Spark Double), Animate Dead, verzögerte Auslöser (Pacts, „at the beginning of the next end step“), Kicker, Channel, Kaskade, Discover.
Was die App nicht versteht, zeigt sie als **„manuell ausführen“** mit dem Kartentext an. Du erledigst es mit den Werkzeugen (Karten bewegen, Marken, Menü) und tippst auf **Erledigt**.

### Grenzen

Eine vollständige Regel-Engine für alle über 27.000 Karten gibt es hier nicht. Gemessen an den 5250 meistgespielten Commander-Karten (EDHREC-Rang bei Scryfall) laufen derzeit rund 57 % aller Karten komplett ohne Handarbeit, bei den Top 100 alle und bei den Top 1000 rund 80 %. `node tools/coverage.mjs <Ordner mit Scryfall-Suchseiten>` misst das nach. Bekannte Vereinfachungen:

- Gegner sind „Goldfische“: keine Gegnerzüge, keine Blocker, keine Antworten.
- Statische Effekte mit „as long as …“ rechnet die App nicht. Dafür gibt es „Bis Zugende ±1/±1“ und Marken.
- Annahmen für Gegner: 5 Handkarten (Jeska's Will), Exotic Orchard und ähnliche Länder geben jede Farbe.
- Erstschlag- und normaler Kampfschaden passieren in einem Schritt.
- Gleichzeitige Auslöser werden in Schlachtfeld-Reihenfolge verrechnet. Über eine Karte → „Fähigkeit/Auslöser manuell ausführen“ löst du einen Auslöser von Hand aus.
- Das automatische Tappen von Mana ist „gierig“ und findet in seltenen Fällen keine Lösung. Dann tappst du im Bezahldialog per Hand.

## Entwicklung

Die App ist eine Web-App ohne Build-Schritt (`web/`, Preact + htm), die eine schlanke Android-Hülle (`app/`) per WebView ausliefert.

```bash
npm test                      # Regel-Engine (Node 22)
npm run test:live             # Abgleich mit echten Scryfall-Daten
python3 -m http.server -d web # im Browser testen: http://localhost:8000
./gradlew assembleDebug       # APK bauen (Android SDK nötig)
```

**Release:** Auf GitHub unter *Actions → Release → Run workflow* eine Version eingeben (z. B. `1.0.0`), oder ein Tag `v*` pushen. Die Action baut die APK und veröffentlicht sie als GitHub-Release.

**Signatur:** Ohne Secrets wird die Release-APK mit einem Debug-Schlüssel signiert, der bei jedem Build neu entsteht. Updates lassen sich dann nur nach Deinstallation einspielen. Für eine feste Signatur:

```bash
keytool -genkeypair -keystore release.jks -alias release -keyalg RSA -keysize 4096 -validity 10000
```

Dann in GitHub unter *Settings → Secrets → Actions* `SIGNING_KEYSTORE_BASE64` (Ausgabe von `base64 -w0 release.jks`) und `SIGNING_PASSWORD` anlegen.

---

Magic Deck Tester ist inoffizieller Fan-Content gemäß der Fan Content Policy und nicht von Wizards of the Coast genehmigt oder unterstützt. Teile der verwendeten Materialien sind Eigentum von Wizards of the Coast. © Wizards of the Coast LLC.
