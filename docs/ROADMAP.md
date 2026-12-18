# Roadmap

Abhakbare Meilensteine zu `docs/PLAN.md`. Eine neue Sitzung macht beim ersten offenen Punkt weiter. Nach jedem Meilenstein: Haken setzen, Abdeckung eintragen, README und CLAUDE.md prüfen.

## Übergabe (zuletzt 18.12.2026, vierte Sitzung): hier weitermachen

**Stand:** Abdeckung Forge 100 % Top 1000 · 90,5 % Top 5000 · 86,0 % alle (kombiniert mit dem Oracle-Parser 92,2 % / 88,8 %). Branch `claude/commander-engine`, alles committet und gepusht, `npm test` grün (447 Tests), Browser-Test (`npm run test:e2e`) grün. Nicht nach `main` mergen; der Nutzer testet den Branch über githack. Decklisten lädt der Nutzer erst hoch, wenn die Engine großflächig läuft.

**In der vierten Sitzung erledigt:** alle sechs gemeldeten Fehler (Liste unten, je mit Commit). Dabei grundsätzlich geändert:
- Dauerhafte Statiken (`Continuous`) wirken jetzt auch außerhalb des Schlachtfelds, wenn `AffectedZone$` es sagt (Stack, Library, Graveyard, Hand, Exile, All): `ch()` wendet die Layer auf jedes Objekt an, `affects()` in `statics.js` prüft die Zone. Auslöser von Zaubern im Stapel (Cascade, Storm …) lesen die verliehenen Schlüsselwörter.
- Permanents behalten, was ihre Fähigkeiten sich merken (`o.remembered`, wie Forges Karte): aktivierte Fähigkeiten starten damit, nach dem Verrechnen schreibt `game.js` die Liste zurück. Ausgelöste Fähigkeiten nahmen schon vorher eine Kopie mit.
- Hellsicht und Überwachen sind Ereignisse (`trig:Scry` mit `ToBottom$`, `trig:Surveil`) und Hellsicht ist ersetzbar (`repl:Scry`); dazu `Dig.FromBottom`, `Dig.RememberMovedToZone`, `trig:TurnBegin`, `valid:ThisTurnCast`, `Play.ForgetPlayed`.
- „Von Hand“ zeigt aus der Bibliothek nur, was der Text erlaubt (`libraryShown()` in `manual.js`: alles bei „search“, sonst die obersten N).
- Fuzz 42 sauber, Fuzz 43 fand Summary Dismissal (`Activated`/`Triggered` als Valid-Kopf für Fähigkeiten im Stapel), behoben. Fuzz 44 sauber. Fuzz 45: Marauding Raptor (bei „kommt ins Spiel“ zeigt `TriggeredCardLKICopy` jetzt auf das Permanent; Schaden an verschwundenen Objekten entfällt) und Dire Fleet Ravager (`/ThirdUp`; `features.js` erkennt jetzt auch Rechenarten ohne Argument), behoben.
- Danach: Schlüsselwörter, die Zaubern verliehen werden, zählen beim Wirken (Chief Engineer: Convoke; `castable` sieht die Karte als den Zauber, der sie würde: `affects()`/`obj()` nehmen dafür ein Objekt außerhalb des Zustands) und beim Verrechnen (Cast Through Time: Rebound); `static:UnspentMana` (Omnath, Electro, Upwelling) und `Count$ManaPool`; Karten ohne Manakosten lassen sich ohne Manakosten wirken (Suspend, Kaskade; vom Nutzer gemeldet).

**Zuletzt (Ende der vierten Sitzung, je ein Commit mit Test in `test/core-blocks.test.js`):**
- 07c5665: `PeekAndReveal.RememberPeeked` (Planar Genesis), `RememberedLKI$Valid` (Winds of Abandon), `ChooseType.ETB` (Multiversal Passage), `DigUntil.Tapped` und `XMax` (Open the Way: „X höchstens …“ begrenzt die X-Frage in `game.js`; `XMax` gilt für jeden Effekt), `Count$NonCombatDamageThisTurn <Quelle> <Ziel>` (Temple of Power), `ChangeZone.WithTotalCMC` (Lively Dirge: bis zu N Karten mit Gesamt-Manawert), Fuzz-46-Fund `TopLibrary_Creature.withoutFlying` (Improvising Aerialist).
- 3e220ac: `MayPlayDontGrantZonePermissions` (As Foretold, Dracogenesis, Darksteel Monolith, One with the Multiverse, Demon of Fate's Design). Solche Statiken erlauben kein Wirken aus anderen Zonen mehr (vorher fälschlich doch), sondern geben eine zusätzliche Wirk-Option `alt: 'MayPlay'` („… wirken (ohne Manakosten)“ / „(alternative Kosten)“); `playPermission(…, dontGrant)` in `statics.js`. Auch aus der Kommandozone, die Commander-Steuer bleibt (`permittedCost(…, tax)`).
- e090f4d: `PutCounter.RememberPut/RememberAmount/CounterNumPerDefined/Optional` (Fangs of Kalonia, Spectacular Showdown, Canopy Gargantuan, Sovereign Okinec Ahau, Earthbender Ascension, Sephiroth). `addCounters()` gibt jetzt die Zahl der gelegten Marken zurück.
- ace03a9: `ChangeZone.ChooseFromDefined` (Colossal Grave-Reaver), `DestAltSVar` (Emeria Shepherd: Schlachtfeld nur bei einer Ebene), `Unimprint` (Duplicant); `ImprintLast`, `NumCards`, `ChoiceZone`, `Amount` ignoriert Forge bei ChangeZone, hier ebenso.
- 76e75f0: Airbend (701.65a: verbannen, der Besitzer darf die Karte für {2} aus dem Exil wirken; `o.airbent`, Option `alt: 'Airbend'`). Ereignis `Airbend` wird erzeugt, ein Auslöser dafür fehlt noch.
- Fuzz 46: ein Fund (oben), Fuzz 47 sauber. **Fuzz 48 (auf 76e75f0) fand einen offenen Fehler, zuerst beheben:** `Token (Charismatic Conqueror): Defined nicht unterstützt: TriggeredCard` (3×, Partie 13). Nachstellen: `node tools/fuzz.mjs 30 48 --only 13`.

**In der dritten Sitzung erledigt (je ein Commit mit Test in `test/core-blocks.test.js`):**
- Bausteine, erster Teil: Phantasmal Image (`Clone.AddTriggers`), Final Fortune (`ExtraTurnDelayedTrigger`), Exploration Broodship (`Continuous.RaiseCost`), Skrelv (Hexproof von Farben/Typen, `Pump.DefinedKW`), Earthbend (Badgermole Cub), Impending (Overlord of the Hauntwoods), `Effect.EffectOwner` (Palace Jailer), Platinum Angel (`repl:GameLoss/GameWin`), Marvin (`GainsAbilitiesOf`), `DisableTriggers` (Elesh Norn MoM, Torpor Orb), `WithMayLook` (Scroll Rack), Vorinclex/Lae'zel (`repl:AddCounter.ValidSource`), Panharmonicon für jeden Auslösermodus und Zone (Echoes of Eternity, Sieges, `SetChosenMode`), Thousand-Year Storm, Mana-Ersetzung beim Tappen (Nyxbloom Ancient, Mana Reflection, Contamination), Mill- und Proliferate-Ersetzung (The Water Crystal, Bruvac, Tekuthal), `ChooseSource` (Deflecting Palm und die Schutzschilde), Blockergrenzen `MinMaxBlocker`, `CanAttackDefender` und `CombatDamageToughness` (Arcades, Doran, Assault Formation).
- Bausteine, zweiter Teil: Homeward Path (`GainControlVariant`, nur `ChangeController$ CardOwner`), Morophon (`ReduceCost.Color/IgnoreGeneric`), Damping Sphere (`RaiseCost.Relative`), Sting (`blockingValid`), `TargetsWithDefinedController`/`TargetsWithSameCreatureType` (Secret Tunnel, Grenzo), Blitz, Mayhem, Sneak, Waterbend (Kosten), `cost:ExileAnyGrave`/`ExiledMoveToGrave` (Academy Rector), Rampage, Support, Manifest dread, „zweite Hauptphase“ (`trig:Phase.PhaseCount`), Cipher, Graft, Conspire (mit `sharesColorWith`, auch `MostProminentColor`), „Whenever you attack a player“ (`AttackersDeclaredOneTarget`), Verbrechen (700.13: `CommitCrime`, `CommittedCrimeThisTurn`), „wenn du das nächste Mal …“ (`OneOff`-Auslöser), `Proliferate.Amount`, Kosten `untapYType` (Halo Fountain), `MustBlock` (509.1c), `Sac<All/…>` (Soulblast), Valid-Köpfe für Objekte (`Remembered.sameName`, `TargetedCard.sameName`, `Targeted.Equipment`), Kosten Blight (701.68a) und `DamageYou`, „diesen Zug geopfert/abgeworfen“, `DifferentCardManaCost`, `suspended`, `wasCastFromGraveyard`, `MaxTotalTargetCMC`, `EnchantedBy <Valid>` (Dawn Evangel), For Mirrodin!, Ravenous, Jump-start, Reinforce, Tribute.
- Bausteine, dritter Teil: Freerunning, „Schaden kann nicht verhindert werden“ (`static:CantPreventDamage`, `DealDamage.NoPrevention`: Stomp/Bonecrusher Giant), Detain (701.35a), Blood-Spielsteine als Typ, `RememberedPlayerOwn`, „dies und eine weitere Zielkreatur“ (`ChangeZone.ThisDefinedAndTgts`), Emerge (mit `Count$Emerged`, `Emerged$CardToughness`), Assist (nur erkannt, siehe Abkürzungen), Awaken (zusätzlicher Knoten am Ende des Fähigkeitsbaums: `treeOf()` hängt `AwakenPut` an), optionale Zusatzkosten `static:OptionalCost` (eigene der Karte und die der Defiler für passende Zauber, mit `ReduceColor`), Kosten Beweise sammeln (701.59a, `defined:Collected`) und Vorzeigen (Behold, 701.4a), `ConditionOptionalPaid`, `Count$OptionalGenericCostPaid`, `Count$Presence_Dragon`, Champion (zwei Schlüsselwort-Auslöser), Enlist (Angriffsauslöser mit kleinem Effekt `Enlist`), `TriggerObjectsAttackers$…`, `TriggerRemembered$Card…`, `defined:Discarded`, „Gegner, die du diesen Zug angegriffen hast“ (Angriffseinträge in `thisTurn(s).attacked` tragen jetzt den Verteidiger), `ChoosePlayer.Random`, `SacrificeAll.RememberSacrificed`, `GainControl.RememberControlled`, `ReduceCost.OnlyFirstSpell`, `Count$CountersAddedThisTurn` (`thisTurn(s).counters`), Descend (700.11: `valid:descended`, `Count$YouDescendedThisTurn`), Kosten `XMin1`, Read ahead (702.155: Startkapitel wählen, frühere Kapitel lösen in dem Zug nicht aus).
- Regelfehler nebenbei: Letzte bekannte Informationen behalten verliehene Auslöser (603.10a, Blitz-„stirbt“); `TriggeredNewCard` fiel auf die LKI-Kopie zurück (Academy Rector); Kostenwahl beim Bezahlen eines Zaubers kennt den Zauber selbst (Conspire).
- Leistung: `dayNight()` und die Angreiferkandidaten lesen Eigenschaften in `readOnly` (119 Permanents: 2 s → 0,14 s pro Aktion). `tools/fuzz.mjs` meldet Aktionen über 3 s als „langsam“.
- Fuzz-Funde behoben: Lapis Orb (Mana mit Zusatz bezahlte keine Ward-Kosten), Alabaster Leech (Zusatzkosten beim Anbieten nicht geprüft), Soulblast (`Sac<All/…>`), Barrin's Unmaking, Dawn Evangel (LKI kennt angelegte Auren), Shuri (zweites, verschiedenes Ziel wird vor dem Anbieten geprüft); die Invariante „lebt mit ≤ 0 Leben“ beachtet jetzt „kann nicht verlieren“ (Abyssal Persecutor). Seed 39: Galactus (`Count$OppGreatestLifeTotal` in einem Valid-Vergleich `lifeEQX`; `features.js` wertet solche SVars jetzt aus). Seed 40: Eye of the Storm lief endlos, weil gewirkte Kopien als Karten galten (108.2: `token` in `eval.js` umfasst jetzt Kopien ohne Karte). Letzte Läufe: Seed 33, 37, 38, 40 (nach dem Fix) und 41 ohne Probleme.

**Arbeitsweise (M9, offener Punkt „alle Commander-legalen Karten“):** Bausteine in der Reihenfolge der Messung, je Baustein ein kleiner Commit.
1. `node tools/coverage.mjs --cards 1000` zeigt die beliebtesten Karten, denen noch etwas fehlt, und die Bausteine, die allein die meisten Karten freischalten. `node tools/missing.mjs "Kartenname"` listet die Lücken einer Karte.
2. Forge-Skript lesen (`grep -n "^Name:<Karte>$" -A15 web/forge/cards.txt`), bei Bedarf Forges Java-Code (Klonbefehl unten in CLAUDE.md).
3. Umsetzen: Effekt-Parameter in `web/core/forge/effects/*.js` (Parameterliste von `effect()` meldet sie an), Valid/Count/Defined in `web/core/forge/eval.js` (am Ende `support(...)`), Statics/Layer in `web/core/statics.js`, Schlüsselwörter in `web/core/keywords.js`, Merkmalserkennung in `web/core/forge/features.js`.
4. Test in `test/core-blocks.test.js` (eine Karte pro Baustein), `npm test`, commit, push.
5. Alle paar Pakete ein Fuzz-Lauf und ein Smoke-Lauf (unten), Funde zuerst beheben.

**Zuerst:** offene Punkte unter „Vom Nutzer gemeldete Fehler“ (neu: Will of the Jeskai) und der Fuzz-48-Fund (Charismatic Conqueror). Underworld Breach und Snapcaster Mage (verliehene Entkommen-/Rückblende-Kosten) liefen bis 75431fd nicht, obwohl sie als unterstützt galten: `kwAltCosts` las nur gedruckte Schlüsselwörter. Ähnliche Fälle (verliehene Schlüsselwörter, die die Engine an anderer Stelle aus `face.keywords` liest) beim Arbeiten im Blick behalten.

**Als Nächstes:** `node tools/coverage.mjs --greedy 25 --within 5000` (Pakete, die in den Top 5000 zusammen am meisten freischalten). Stand jetzt: `api:Play` 6, `api:PutCounterAll` 5, `api:DigUntil` 5, `api:CopyPermanent` 5, `trig:DiscardedAll` 5, `api:Dig` 5, `api:CopySpellAbility` 5, `trig:UnlockDoor` 5, `kw:Paradigm` 5, `api:Effect` 4, `api:Token` 4, `trig:SpellCast` 4, `api:Charm` 4, `static:ManaConvert` 4; einzelne Karten mit `node tools/coverage.mjs --cards 600 --within 5000`. Von der alten Liste unten sind Airbend und UnspentMana erledigt.
**Ältere Liste (beliebteste Karten mit Lücken, Rang ~1100–2000):** Ugin the Ineffable (`Token.ImprintTokens`, `Effect.ImprintCards`), Sephiroth (`repl:Transform`), Electro und Ashling (`static:UnspentMana`), Wheel of Misfortune (`ChooseNumber.Secretly`), Chromatic Orrery und Agatha's Soul Cauldron (`static:ManaConvert`), Vigor (`repl:DamageDone.ExecuteMode`), Wandering Archaic (`DigMultiple`), Muraganda Raceway (Start your engines, `cond:MaxSpeed`), All Will Be One (`trig:CounterPlayerAddedAll`), Avatar's Wrath (Airbend), Invasion of Ikoria (`AssignCombatDamageAsUnblocked`), Deadeye Navigator (Soulbond), Mantle of the Ancients, Rain of Riches, Odric, Ojer Axonil (`count:NonCombatDamageThisTurn`), Goblin Welder, Twinning Staff (`repl:CopySpell`), Commandeer (`ControlSpell`), Angel's Grace (`repl:LifeReduced.Result`), Inti (`trig:DiscardedAll`), Oath of Teferi und The Chain Veil (`static:NumLoyaltyAct`).
Danach die Bausteine mit den meisten Freischaltungen (`node tools/coverage.mjs`, Abschnitt „Schalten allein …“): Banding 31, Venture 21 und Initiative 11 (beide brauchen Dungeon-Karten, die `tools/forge-import.mjs` noch nicht importiert), `Effect.ImprintCards` 15, Visit 15 (Attraktionen, eher nicht), Craft 13, Airbend 11, `Attach.Choices` 11, `repl:DamageDone.ExecuteMode` 10, Phasing 10, Haunt 10, `Discard.RevealNumber` 10, `ChooseNumber.ChooseAnyNumber` 9. Häufig, aber nur zusammen mit anderem: Sticker (48), Start your engines/`MaxSpeed` (41), `SetLife` (36), Empower (35), Mutate (34), Vote (33), `static:CantTarget` (33), Incubate (33), Saddle (31).

**Prüfwerkzeuge:**
- Fuzz: letzte Läufe Seed 33–48 (je 30 Partien, ca. 4–5 Minuten), Funde behoben bis auf Charismatic Conqueror (Fuzz 48, siehe oben). Nächster Lauf im Hintergrund: `node tools/fuzz.mjs 30 49 > <Notizordner>/fuzz49.txt 2>&1`. Eine Partie, die lange in einem Zug hängt, ist meist eine Schleife: auf dem Commit des Laufs in einem Worktree `FUZZ_TRACE=1 node tools/fuzz.mjs 30 <Seed> --only N` laufen lassen; das Spielprotokoll pro Aktion zeigt eine dort eingefügte Zeile `if (process.env.FUZZ_LOG) console.error(line)` in der Protokollschleife. Beim Commit nach `npm test` auf `# fail 0` prüfen (`grep -q`), nicht nur die Zeile ausgeben: so rutschte einmal ein roter Test durch. Eine Partie mit `--only N` nachspielen geht nur auf demselben Commit (der Kartenpool wächst mit jedem Baustein): dafür `git worktree add <Ordner> <Commit>` und dort spielen. `FUZZ_STACK=1` druckt bei Ausnahmen den Stack, `FUZZ_TRACE=1` jede Aktion mit Nummer.
- Smoke (neu): `node tools/smoke.mjs 1000 --from 0` wirkt jede voll unterstützte Top-Karte in einer Standardsituation und aktiviert ihre Fähigkeiten. Findet Karten, die als unterstützt gelten, aber nie angeboten werden oder hängen (so kamen Animate Dead, Curse of the Swine, Junk Winder, Beseech the Queen, Heap Gate, Chain of Smog, Vraska ans Licht). Top 6000 zuletzt ohne echte Funde; übrig sind nur Situationsfälle (z. B. „nur im Kampf“, „angreifende Kreatur“, „Spielstein nötig“, Rise of the Eldrazi braucht {C}{C}{C}).
- Weder Fuzz noch Smoke finden Regelfehler ohne Absturz (Beispiel: Schlüsselwortmarken gaben bis zu dieser Sitzung kein Schlüsselwort). Beim Umsetzen eines Bausteins die Nachbarregeln mitprüfen.

**Stolpersteine aus den letzten Sitzungen:**
- Karten, die nicht in `test/data/cards.json` stehen, laufen in Tests trotzdem (Werte aus dem Forge-Skript). `find(s, name)` sucht den Namen der Vorderseite und wirft, wenn nichts gefunden wird.
- Fragen mit nur einer Möglichkeit beantwortet die Engine selbst (auch Modus und Ziel). Wer im Test darauf antwortet, bekommt einen Fehler mit leerem `decision`.
- Die Standardwahl bei Zielen ist das Minimum (mindestens ein Ziel); `ask.validate` steht nicht in `s.decision`, eine ungültige Antwort wirft beim `answer`.
- Fliegende Angreifer ohne mögliche Blocker: Die Blockfrage kommt nicht.
- Testtische mit leerer Bibliothek enden beim nächsten Ziehen („Das Spiel ist vorbei“): Schleifen, die auf eine Frage warten, laufen sonst bis Spielende.
- Ein Zonenwechsel gibt der Karte eine neue id (400.7). `current(s, id)` in `zones.js` findet die neue id innerhalb des Zuges (Flicker).
- Kosten, die einer Karte beim Wirken oder Aktivieren gezahlt werden und später gelesen werden (geopfert, abgeworfen, einberufen, Leben für Phyrexian-Mana), stehen am Stapelobjekt (`so.sacrificed`, `so.discarded`, `convoked`, `phyrexianLife`) und gehen über `carry` (Auflösen in `game.js`) auf die bleibende Karte.
- Aktivierte Fähigkeiten auf dem Stapel tragen `props` (Loyalty, Exhaust, hasTapCost …), damit `valid()` „Activated.Loyalty“ prüfen kann.
- Wiederholbare Modi (Confluences) haben Schlüssel `Modus#2`, `Modus#3` (`modeNodes()` in `forge/ability.js`).

**Neue Abkürzungen der dritten Sitzung (Kommentar `shortcut:` im Code):** Assist: niemand hilft beim Bezahlen (erlaubt, aber im Teamspiel ausbauen); Enlist tappt im Angriffsauslöser statt beim Deklarieren; Emerge opfert schon beim Ankündigen statt mit den übrigen Kosten; `Presence_Dragon` prüft „kontrollierte einen Drachen“ beim Verrechnen statt beim Wirken; Tribut: der Gegner zahlt standardmäßig nicht (Bots); `MustBlock` gilt den ganzen Zug (auch bei „bis Kampfende“), `BlockAllDefined$` verlangt nur einen der Angreifer; Waterbend rechnet bei der Prüfung wie Convoke; `GainControlVariant` nur „an die Besitzer“. Mehrere Mana-Ersetzungen gelten in der Reihenfolge der Permanents, nicht in einer vom Spieler gewählten (616.1); `ReplaceType$ Any` macht alles Mana zu einer Farbe; `ChooseSource` bietet keine Embleme und keine Karten an, auf die sich Stapelobjekte beziehen; Hexproof von anderen Eigenschaften als Farbe/Typ gilt als volles Hexproof.
Ältere: Schlüsselwortmarken mit dem Zeitstempel des Objekts statt der einzelnen Marke; Angriffsobergrenze pro Verteidiger (Crawlspace) zusammen mit Angriffspflichten nicht abgestimmt; MayFlashSac nur „am Ende des Zuges opfern“; Suchkontrolle (Opposition Agent) nur für Bibliothekssuchen.

**Offen beim Nutzer:** Abaddon und Suspend sind bestätigt. Noch gegenprüfen: Divining Top, Spawning Kraken, Leaf-Crowned Elder mit Leyline, Kenessos-Deck mit Planetarium/Temporal Anchor/Matoya, Spock). Flackern mit Rückkehr am Ende des Zuges hat der Nutzer in einer echten Partie bestätigt (10.12.2026).

**Danach:** M10 (Leistung) und erst ganz am Ende M11 (Bedienungswünsche des Nutzers).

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
- [x] Ereignisbus, APNAP mit Reihenfolgewahl (603.3b), LKI (603.10), Ward, verzögerte Auslöser, „wenn du diesen Zauber wirkst“
- [x] Schlüsselwort-Fähigkeiten aus Forge-`K:` (Equip, Cycling, Flashback, Enchant, Kicker, Evoke, Echo, Overload, Delve, Mentor, Suspend …), Scry/Dig/Surveil
- [x] Ersetzung (614–616) für Zonenwechsel, „kommt getappt ins Spiel“, Enttappen; Schaden/Ziehen folgen mit M9
- [x] Layersystem (613) ohne Abhängigkeiten (613.8), Forge-Statics (Continuous, Kostensenkung, alternative Kosten, MayPlay, Kampfregeln)
- [x] Kopien von Zaubern (707.10), Wirken während der Verrechnung, zusätzliche Phasen (500.8), Transformieren (701.27), Energie
- [x] Alle Karten in `web/decks/` voll ausführbar (Zufallsspiele: 16 × 30 Züge ohne Absturz, rund 0,7 s pro Spiel)
- Was noch fehlt: Abschnitt „Bekannte Lücken im neuen Kern“ unten.

## M5 Bots und Simulation
- [x] Bots Leicht / Mittel / Schwer auf Stapel und Priorität (`web/core/bot.js`), entscheiden nur aus ihrer `view`
- [x] `invariants.js`: Zonen, Kartenzahl, Leben, ausgeschiedene Spieler ohne Objekte, Priorität erst nach SBA und Auslösern (117.5); `leaks()`: keine verdeckten Infos in Sichten
- [x] Simulationstest: 4 Bots, Decks aus `web/decks/`, feste Seeds, bis Spielende, Prüfung nach jedem Zug (5 Partien, rund 11 s)
- [x] Leistung: Eigenschaften und Statics einmal pro lesendem Abschnitt, auch für `view` (Partien bis 3× schneller)

## M6 Oberfläche (erster großer Engine-Meilenstein mit M3–M5)
- [x] Spielfeld nur aus `view` (`web/board.js`), jede Eingabe eine Aktion für `act()`; Stapel mit Zielen, Prioritätsanzeige, Auto-Pass, „Volle Kontrolle“, Stopps pro Segment (☰ → Einstellungen)
- [x] Dialoge für alle Fragearten, vorbelegt mit der Standardantwort: Ziele auf Spieler und Objekte, Modi, X, Reihenfolge, Bezahlen mit Überschreiben, Angreifer, Blocker, Schadensverteilung, „Hand ansehen“
- [x] Solo-Modus als Tisch mit Platzhalter-Gegnern (`dummy`: keine Züge, keine Fragen), alte Engine (`engine/game.js`, `table.js`, `bot.js`) entfernt; Bot-Stufe am Tisch wählbar
- [x] WLAN schon auf dem Kern: Gastgeber hält den Zustand, Gäste schicken Aktionen und bekommen `view` ihres Platzes
- [x] Playwright-Test (`npm run test:e2e`, eigener CI-Job): du + 3 Bots bis Spielende, danach Solo bis Zug 5 (rund 20 s)

## M7 Netzwerk auf neuem Kern
- [ ] Austauschbarer Transport, Test mit zwei Transporten im Speicher (fremde Hände nie sichtbar, Aktionen fremder Plätze abgelehnt), Wiederverbinden. Gastgeber-Zustand, Aktionen als Nachrichten und Sichten pro Gerät laufen seit M6.

## M8 Rückfallebene „von Hand“
- [x] Pro Effektknoten: fehlt ein Baustein oder Parameter (`missing` aus `features.js`), fragt die Engine `manual` („von Hand ausführen“, mit Text und fehlenden Merkmalen); kennt sie den Effekt, bietet sie „Automatisch versuchen“ an. Bricht ein Effekt mit Fehler ab, ebenfalls (`web/core/manual.js`)
- [x] Werkzeuge als prüfbare Änderungen (`editError`, Vertrauensgrenze für Gäste): verschieben, Marken, tappen, +X/+X bis Zugende, anlegen, Leben, ziehen, mischen, Spielsteine. Während der Frage sind sie Antworten (Wiederholung bleibt deterministisch), sonst die Aktion `{type: 'manual', edits}` mit Priorität
- [x] Karten mit unbekannten Zielen oder Kosten und Karten ohne Forge-Skript „von Hand wirken“, Fähigkeiten mit Lücken „von Hand aktivieren“: Mana, Tappen, Leben usw. zahlt die Engine, den Rest der Spieler; Auren von Hand fragen, was sie verzaubern
- [x] Spielfeld: Dialog, Werkzeuge in der Kartenansicht, ☰ → „Von Hand“, Mana vorab erzeugen (`view.mana`), Lücken pro Karte in der Ansicht und im Protokoll beim Betreten des Spielfelds; Bots ignorieren Aktionen „von Hand“
- Oracle-Adapter verworfen: Sein „versteht die Karte“ zählt auch Schritte, die im Goldfish nichts taten, und er wäre ein zweites Regelmodell neben Forge (Stapel, Ersetzung, Layer). `engine/cards.js`/`effects.js` bleiben nur für den Vergleich in `tools/coverage.mjs`.

## Vom Nutzer gemeldete Fehler (aus echten Partien)

Fehler, die beim Spielen auffallen, kommen hierher und gehen vor neuen Bausteinen. Erledigte bleiben mit Commit stehen.
- [ ] „Jeskais Will“ gibt kein Mana, wenn man die Option wählt (gemeldet 18.12.2026, noch nicht untersucht). Vermutlich Will of the Jeskai (Forge-Name, {3}{R}, Modi: „jeder darf die Hand abwerfen und fünf ziehen“ / „Spontanzauber und Hexereien im Friedhof erhalten Rückblende“; mit eigenem Commander beide). Die Karte hat eine Lücke (`api:Discard.RememberDiscardingPlayers`), der erste Modus läuft deshalb „von Hand“. Unklar, welche Option gemeint ist und was „Mana“ hier heißt; Kandidaten: die verliehene Rückblende (Kosten = Manakosten, `kwAltCosts` ohne Parameter) wird nicht angeboten oder nicht bezahlt, oder die Modus-/Kostenwahl. Erst nachstellen (Commander auf dem Feld, beide Modi), bei Unklarheit den Nutzer fragen.
- [x] Suspend-Karten ohne Manakosten (Ancestral Vision, Wheel of Fate) werden nicht gewirkt, wenn die letzte Zeitmarke entfernt wird (gemeldet 18.12.2026). Ursache: Karten ohne Manakosten bot `spellOptions()` nie zum Wirken an, auch nicht „ohne Manakosten zu zahlen“ (118.6a erlaubt das). Behoben: `spellOptions(s, o, free)`, gilt auch für Kaskade und andere Gratis-Wirkungen (Living End). Test in `test/core-cards.test.js`. Vom Nutzer bestätigt (18.12.2026).
- [x] Abaddon the Despoiler gibt Zaubern kein Cascade (gemeldet 18.12.2026; vom Nutzer am 18.12. bestätigt: geht. Die erneute Meldung kam vom Browser-Zwischenspeicher, im Inkognito-Fenster lief schon der Fix. Beim Testen deshalb Commit-Links verwenden oder hart neu laden). Nachgestellt mit Kuja, Genome Sorcerer (Engine, echtes Solo-Spiel mit Abaddon als Commander, und über die Oberfläche im Browser): die Kaskade kommt jedes Mal. Auf dem Stapel hieß der Auslöser aber nur „Kuja (Fähigkeit)“; jetzt „Kuja (Cascade)“, im Protokoll „Auslöser: Kuja … (Cascade)“. Der Dialog „Karte wirken (ohne Manakosten)“ zeigt die getroffene Karte und hat jetzt einen Knopf „Nicht wirken“ (8da0f62; vorher nur durch Abwählen möglich, gilt für alle optionalen Auswahlen). Falls es beim Nutzer weiter fehlt: Protokoll ab „wirkt Kuja“ erbitten. Fix in e4c6313: Statiken mit `AffectedZone$ Stack` wirkten nur auf Permanents, und der Cascade-Auslöser las nur gedruckte Schlüsselwörter. Skript: `Continuous`-Statik mit `AffectedZone$ Stack`, `Affected$ Card.YouCtrl+YouOwn+wasCastFromHand+cmcLEX`, `AddKeyword$ Cascade`, X = Lebenspunkte, die Gegner in diesem Zug verloren haben. Der Nutzer bestätigt: ein Gegner hatte in dem Zug schon Leben verloren, an X lag es also nicht. Vermutlich: der Cascade-Auslöser beim Wirken liest die Schlüsselwörter der Karte selbst, nicht die durch Statiken verliehenen (`kwTriggers`/Stapel-Liste in `triggers.js`), oder `wasCastFromHand` ist beim Sammeln der Auslöser noch nicht gesetzt. Test mit Abaddon nach Schaden an einem Gegner.
- [x] Sensei's Divining Top (gemeldet 17.12.2026), behoben in 6166572: der Reihenfolge-Dialog zeigt die Karten (gilt für alle Reihenfolgefragen über Karten: Scry, Dig, Ponder …). beim Umordnen der obersten Karten stehen nur die Namen da, die Karten selbst (Bilder) fehlen. Vermutlich der Dialog für Reihenfolge in `web/board.js` (`DIALOGS`), der keine `CardView` zeigt; prüfen, ob andere Reihenfolge-/Bibliotheksdialoge (Scry, Dig, Ponder …) dasselbe Problem haben.
- [x] Spawning Kraken (gemeldet 17.12.2026), behoben in 6166572: Scryfall liefert zuerst den doppelseitigen Spielstein „Fish // Kraken“, die Anzeige nahm dessen erste Seite. Jetzt die Seite mit dem Namen des Spielsteins; der Bildzwischenspeicher heißt neu `mdt.tokenArt2`, damit alte falsche Einträge verschwinden. erzeugt laut Engine einen 9/9-Kraken (`u_9_9_kraken`), angezeigt wird aber ein 3/3-Fisch, der beim Sterben einen 6/6 erzeugt. Vermutlich wählt die Anzeige das Spielstein-Bild nach Name/Typ falsch aus (Scryfall-Token-Suche); Spielstein-Zuordnung allgemein prüfen (Name + Stärke/Widerstand + Farbe).
- [x] Leaf-Crowned Elder beachtet Leyline of Transformation nicht (gemeldet 17.12.2026), behoben in e4c6313 (gleiche Ursache wie Abaddon; Conspiracy und Arcane Adaptation profitieren mit): die oberste Karte teilt dann einen Kreaturtyp, wird aber nicht als passend erkannt. Beobachtung des Nutzers: Sakura-Tribe Elder (teilt Shaman von sich aus) ließ sich wirken, Thassa, God of the Sea oben nach einem Scry nicht (teilt nur über Leyline einen Typ); Matoya zog beim Scry nichts (siehe Hellsicht-Eintrag). Leyline ist eine Statik, die auch für Kreaturkarten außerhalb des Spiels gilt („creature cards you own that aren't on the battlefield“); vermutlich wendet `ch()`/Layer 4 sie nur auf Permanents an. Prüfen, für Karten in Bibliothek/Hand/Friedhof (auch Conspiracy, Arcane Adaptation).
- [x] Deck mit Kenessos (gemeldet 17.12.2026), behoben in 5472e3f (Planetarium „einmal pro Zug“ braucht dazu, dass die Karte sich merkt, was sie gewirkt hat). Zur Frage „Lücken still“: Permanents mit Lücken in Auslösern/Statiken schreiben beim Betreten „⚠ … von Hand – …“ ins Protokoll (`game.js`); mehr Markierung erst, wenn das im Spiel nicht reicht. Kenessos, Priest of Thassa gibt kein „Hellsicht +1“; Planetarium of Wan Shi Tong löst beim Hellsehen nicht aus; mit The Temporal Anchor werden die Karten nicht ins Exil gelegt (bleiben unter der Bibliothek) und lassen sich daher nicht wirken. Ebenso Matoya, Archon Elder: zieht nicht, wenn man hellsieht (z. B. mit Thrasios, Triton Hero; gemeldet 17.12.2026), gleiche Ursache `trig:Scry`/`trig:Surveil`. Ursache: allen diesen Karten fehlen Bausteine (`node tools/missing.mjs`): Hellsicht ist weder Ereignis noch ersetzbar. Fehlen: `trig:Scry` (mit `ToBottom$` und `TriggerCount$ScryBottom`), `trig:Surveil`, `repl:Scry` (`ReplaceCount$Num`), dazu `Dig.FromBottom`, `Dig.RememberMovedToZone`, `trig:TurnBegin`, `valid:ThisTurnCast`. Beheben: im Effekt `Scry` (`web/core/forge/effects/library.js`) vor dem Hellsehen eine Ersetzung `Scry` anbieten (wie Mill/Proliferate in `replace.js`) und danach ein Ereignis `Scry` mit Zahl und Anzahl unten ausgeben, ebenso `Surveil`; Auslösermodi in `triggers.js`. Je ein Test mit den drei Karten. Grundsätzlich: Fehlt ein Auslösermodus oder eine Ersetzung, passiert heute stillschweigend nichts (anders als bei Effekten, die „von Hand“ angeboten werden). Prüfen, ob Auslöser/Ersetzungen mit Lücken wenigstens im Protokoll oder an der Karte als „wird nicht automatisch ausgeführt“ markiert werden können, damit Spieler es merken.
- [x] Commander Spock zeigt beim Betreten (und beim Angriff) die ganze eigene Bibliothek, aufgedeckt wird aber nur die oberste Karte (gemeldet 10.12.2026). Ursache: Spock hat eine Lücke (`api:Play.ForgetPlayed`), der Teil läuft deshalb „von Hand“, und `manual()` in `web/core/manual.js` gibt bei jedem Text mit „library“ die ganze Bibliothek als `reveal` mit (gedacht für „durchsuche deine Bibliothek“). Beheben: (1) `Play.ForgetPlayed` umsetzen (9 Karten), damit Spock automatisch läuft; (2) in `manual()` nur zeigen, was der Effekt erlaubt: ganze Bibliothek nur bei einer Suche (`ChangeZone` mit `Origin$ Library` und `ChangeType$`, „search“), bei „top card/top N“ (`PeekAndReveal`, `Dig`, `DigUntil`, `RevealTop`) nur die obersten N Karten, sonst nichts. (3) Ähnliche Fälle suchen, in denen mehr aufgedeckt oder gezeigt wird als gedacht: alle Stellen mit `reveal`/`lookers` in `web/core/` und `web/board.js`, die Sicht `view(s, seat)` gegen versteckte Zonen prüfen (`leaks()` in `invariants.js` erweitern, sodass eine `manual`-Frage mit zu großem `reveal` als Leck zählt), dazu ein Test mit Spock. Behoben in 38aa9b5: `Play.ForgetPlayed`, `libraryShown()` in `manual.js`. `leaks()` bleibt, wie es ist: es kann nicht wissen, was ein Text zeigen darf, und vertraut `ask.reveal`.
- [x] Flicker-Effekte schicken die Karte ins Exil und holen sie nie zurück (gemeldet 10.12.2026). Ursache: Karten mit `RememberTargets$` (Ephemerate, Cloudshift, Restoration Angel, Momentary Blink, Felidar Guardian …) merkten sich die id vor dem Exil, nach dem Zonenwechsel (400.7) fand die Rückholung die Karte nicht mehr. Behoben: `current()` in `zones.js`, `Remembered`/`Targeted`/`DelayTriggerRemembered` folgen der Karte innerhalb des Zuges. Bei einem geflickerten Commander ist „in die Kommandozone?“ jetzt mit Nein vorbelegt, wenn ein verzögerter Auslöser ihn zurückholt (sonst blieb er dort). Test: „flicker returns the card“ in `test/core-blocks.test.js`.
- [ ] Gegenprobe Flicker mit Rückkehr im Endsegment: Flickerwisp, Conjurer's Closet, Thassa, Charming Prince, Yorion liefen im Test schon vorher. Falls es beim Spielen wieder auftritt: Kartenname notieren, dann nachstellen.

## M9 ff. Abdeckung
- [x] Top 1000 ≥ 90 % (8.12.2026: 90,2 %; 9.12.2026: 97,2 %; 10.12.2026: 98,1 %)
- [x] Top 5000 ≥ 80 % (9.12.2026: 80,7 %; 10.12.2026: 82,9 %, abends 89,5 %)
- [ ] alle Commander-legalen Karten (10.12.2026: 85,5 % mit Forge, 88,4 % kombiniert)

## M10 Leistung
- [ ] Sehr viele Auslöser auf einmal ohne quadratische Wiederholung (siehe „Bekannte Lücken“)

## M11 Bedienung (Wünsche, Priorität gering: erst angehen, wenn die Engine fertig ist)
- [ ] In den Kampf und in den Endschritt geht der aktive Spieler selbst weiter, auch wenn er nichts tun kann. Heute geht der Auto-Pass (`autoPass()` in `game.js`) dort automatisch weiter und verrät den Gegnern, dass die Hand nichts mehr hergibt.
- [ ] Blocker deklarieren: sichtbar machen, welcher Blocker welchen Angreifer blockt (Linie oder Markierung). Bedienung umdrehen: erst den eigenen Blocker antippen, dann die Kreatur, die er blockt.
- [ ] Spielbeginn: ein Würfelwurf, den alle Spieler sehen, entscheidet, wer anfängt (103.1, Zufall über den Seed im Zustand).
- [ ] Zug zurücknehmen (Fehlklick). Zwei Schalter im Menü: erstens, ob Zurücknehmen erlaubt ist; zweitens, ob jeder frei zurücknehmen darf oder die Mitspieler abstimmen. Ansatz: frühere Zustände aufbewahren (`act()` ist deterministisch). Nicht über neue verdeckte Informationen hinweg (Ziehen, Mischen, Aufdecken), sonst sieht man die nächste Karte.

## Bekannte Lücken im neuen Kern

Stand 10.12.2026 (M9-Pakete). Welche Bausteine Karten noch brauchen, misst `node tools/coverage.mjs` (`--cards 50`: die meistgespielten Karten, die noch nicht voll laufen, mit dem, was fehlt). Das Werkzeug sieht aber nur Bausteine, die ganz fehlen. Hier steht zusätzlich, was es nicht sieht: fehlende Regeln und Vereinfachungen. Im Code sind Vereinfachungen mit `// shortcut:` markiert. Erledigtes hier streichen.

**Regeln, die noch fehlen**

| Was | Regel | wann |
|---|---|---|
| Schaden teilweise umleiten (`ReplaceSplitDamage`); „überspringe deinen nächsten Zug“ (`BeginTurn`) | 614 | M9 |
| Abhängigkeiten im Layersystem | 613.8 | M9 |
| `Remembered` gilt nur innerhalb einer Fähigkeit (Forge merkt es sich an der Karte über Fähigkeiten hinweg) | – | M9 |

**Vereinfachungen** (läuft, aber nicht ganz nach Regel)

| Was | Regel | wann |
|---|---|---|
| Aussetzen: der letzte Zeitmarker ist kein eigener Auslöser; die Eile bleibt auch nach einem Kontrollwechsel | 702.62a | M9 |
| „Teilt einen Kreaturtyp“: alle Untertypen zählen (falsch nur bei Stammes-/Kindred-Karten) | 205.3m | M9 |
| Einberufen/Improvisieren: bei der Vorprüfung zählt jede ungetappte Kreatur bzw. jedes ungetappte Artefakt als {1}, auch wenn es schon Mana liefert; reicht es dann nicht, wird das Wirken abgelehnt | 702.51a, 702.126a | M9 |
| Power-up: ein farbiges Symbol der Manakosten bezahlt kein Hybridsymbol der Aktivierungskosten, es senkt nur generisches Mana | 702.193b | M9 |
| „Stirbt sie in diesem Zug, stattdessen ins Exil“ (`ReplaceDyingDefined`) wirkt wie Endgültigkeit vor anderen Ersetzungen | 614.1a | M9 |
| Werwolf-Bedingungen („letzten Zug kein Zauber“) werden beim Auslösen geprüft, nicht noch einmal beim Verrechnen | 603.4 | M9 |
| Endgültigkeitsmarken wirken vor anderen Ersetzungen, ohne Wahl der Reihenfolge | 122.1h, 616.1 | M9 |
| „Mit Marken ins Spiel zurück“ (`WithCountersType`): die Marken kommen direkt nach dem Zonenwechsel, nicht beim Eintreten | 122.6 | M9 |
| Mit der Kontrolle verliehene Schlüsselwörter (`AddKWs`) enden mit dem Zug oder nie, nicht bei anderem Kontrollverlust | – | M9 |
| Eingeschränktes Mana: nur „Zauber …“/„Fähigkeiten …“ (`Spell.`/`Activated.`), andere Einschränkungen (X-Kosten, kumulative Versorgung) erlauben nie das Ausgeben | 106.6 | M9 |
| X in Nicht-Mana-Kosten (Opfere X …) zählt bei der Vorprüfung als 0; beim Bezahlen stimmt es | 107.3 | M9 |
| Werte des gewirkten Zaubers in Auslösern (`CastSA>`) kommen von der Quelle des Auslösers | – | M9 |
| „Diesen Zug aktiviert“ gibt es nur für Ausrüsten | – | M9 |
| Ersetzungseffekte außerhalb des Schlachtfelds wirken nur für die Karte selbst (Effekte in der Kommandozone ausgenommen) | 614.12 | M9 |
| Klone „bis …“: nur „bis Zugende“; Kopier-Ausnahmen gelten als Layer 1 vor allen anderen Effekten | 707.9b | M9 |
| Kaskade legt den Rest in Exil-Reihenfolge unter die Bibliothek, nicht zufällig | 702.85a | M9 |
| Kostenerhöhungen mit variablen Zusatzkosten (`RaiseCost` mit `Cost$ PayLife<X>`, `Discard<X/…>`) wirken nicht; feste (`Cost$ PayLife<3>`, `B`) ja | 601.2f | M9 |
| Myriad: die Kopien greifen nur Spieler an, keine Planeswalker | 702.116a | M9 |
| Modi „nicht in deinem letzten Kampf gewählt“: zählt die letzte Wahl dieser Quelle, auch wenn danach ein Kampf ohne Wahl lag | – | M9 |
| Umbra armor und Regeneration zugleich: Umbra armor wirkt zuerst, ohne Wahl | 616.1 | M9 |
| Spleißen: die Ziele der gespleißten Karten zählen nicht bei „alle Ziele ungültig“ | 608.2b | M9 |
| Fusion: nur beim Wirken der linken Hälfte angeboten; der Zauber hat die Eigenschaften der linken Hälfte | 702.102c | M9 |
| Prototyp: Kopien eines Prototyps bekommen dessen Werte nicht mit | 718.3c | M9 |
| Harmonisieren: bei X-Kosten senkt die getappte Kreatur nichts; Verluste X (Ob Nixilis) und Verschlingen X fehlen | 702.180a | M9 |
| Flicker: `current()` findet eine Karte nach dem Zonenwechsel nur innerhalb des Zuges | 400.7 | M9 |
| Einbalsamieren/Verewigen: der Spielstein behält die Manakosten | 702.128a | M9 |
| Lernen: keine Lektionen von außerhalb des Spiels, nur „abwerfen, dann ziehen“ | 701.48a | bleibt |
| „Käme der Zauber in den Friedhof, stattdessen ins Exil“ (`ReplaceGraveyard`) gilt nur beim Verlassen des Stapels, nicht später im Zug | 614.1a | M9 |
| Sehr viele Auslöser auf einmal (Incoming!, Hunderte Objekte): jede Antwort spielt die Verrechnung von vorn ab (Wiederholung in `ask.js`), das wird quadratisch langsam | – | M10 |
| Ausgraben: „würde es das Spielfeld verlassen, stattdessen ins Exil“ wirkt wie Endgültigkeit vor anderen Ersetzungen | 702.84a | M9 |
| Schutzschild über mehrere Ereignisse („verhindere die nächsten 3 Schaden“ als `Number$`-SVar) verhindert jedes Mal den vollen Betrag | 615.7 | M9 |
| Stärke/Widerstand „*“ ist außerhalb des Schlachtfelds 0 | 208.2 | M9 |
| Bots nutzen von Forges KI-Hinweisen nur `IsCurse$`; Schwer ist in der Simulation nicht klar stärker als Mittel | – | M9 |
| Statische Kontrolle (Control Magic) wird mit den zustandsbasierten Aktionen abgeglichen, nicht mitten in einer Verrechnung | 613.1b | M9 |
| Blockier-Pflichten (Lure, „muss geblockt werden“) werden einzeln geprüft statt über alle Blockmöglichkeiten maximiert; bei Bedrohlichkeit gelten sie nicht | 509.1c | M9 |
| Karte benennen: freie Eingabe, aber `ValidCards` (z. B. „Nichtland-Karte“) wird bei getippten Namen nicht geprüft; ohne sichtbaren Namen nennt niemand etwas | 201.3 | M9 |
| „Mana, als wäre es Mana jeder Art“: farbige Symbole zählen als generisch, auch Hybrid und Phyrexanisch | 609.4b | M9 |
| „Bibliothek und/oder Friedhof durchsuchen“: beide Zonen werden immer zusammen angeboten | 701.23 | M9 |
| Jederzeit ansehen (`MayLookAt`): nur die oberste Bibliothekskarte, nicht „die obersten X“ | – | M9 |
| Bots kennen ihr Mana nur grob (ungetappte Länder und Manasteine) und nehmen nie Mana von Hand | – | M9 |
| Invariante „Manapool leer zwischen Segmenten“ fehlt: dafür bräuchte die Prüfung den Verlauf; die Engine leert die Pools selbst (500.4) | – | bleibt |
| Automatisches Tappen sucht gierig und kann ausgefallene Lösungen übersehen; der Spieler kann von Hand tappen | 601.2g | bleibt |
| Karten ohne Forge-Skript: nur Werte von Scryfall, alle Fähigkeiten von Hand | – | M9 |
| Statische Fähigkeiten und Auslöser mit fehlenden Bausteinen wirken nicht (nur Hinweis im Protokoll); Fähigkeiten und Effekte fragen „von Hand“ | – | M9 (Bausteine) |
| Von Hand gewirkte Zauber und Fähigkeiten haben keine Ziele: Fluchsicher, Schutz und „alle Ziele ungültig“ prüft der Spieler; restliche Kosten zahlt er beim Wirken von Hand | 601.2c, 608.2b | bleibt |
| Von Hand aufs Schlachtfeld gebrachte Karten kontrolliert der Handelnde | – | bleibt |
| Stapel zeigt Ziele als Namen, keine Pfeile; Zielwahl im Dialog statt auf dem Spielfeld | – | bleibt vorerst |
| Kein Rückgängig (wie Arena); nur „Abbrechen“ beim Wirken und Aktivieren | – | bleibt |

**Häufigste fehlende Bausteine** (alle Commander-Karten, Stand 8.12.2026 nachts; Zahl = Karten, die ihn brauchen): `api:ChooseSource` 66, `static:CanAttackDefender` 54, `kw:StickerSheet` 48, `api:Play.CopyCard` 46, `valid:sameName` 45, `static:MinMaxBlocker` 42, `api:RepeatEach.UseImprinted` 41, `valid:ManaAbility` 41, `api:Venture` 37, `kw:Banding` 37.

**Fuzz-Test:** `node tools/fuzz.mjs [Partien] [Seed]` (`--only N` spielt nur Partie N nach) lässt vier Bots mit Zufallsdecks aus voll unterstützten Karten spielen und listet, was zur Laufzeit scheitert (Fehler, „Nicht automatisch“, angebotene, aber abgelehnte Aktionen, verletzte Invarianten). Das findet Karten, die laut Messung laufen, es aber nicht tun. Gefundenes und Behobenes: „eine oder mehrere …“-Auslöser (ChangesZoneAll) und „wird getappt/enttappt“ feuerten nie; `Duration$` wurde meist als „bis Zugende“ gelesen; Mox Diamond stürzte ab.

## Abdeckung (Verlauf)

| Datum | Forge | Oracle-Parser | kombiniert | Bemerkung |
|---|---|---|---|---|
| 7.12.2026 | 0 % | ca. 57 % (Top 5250, alte Messung) | – | Ausgangslage |
| 7.12.2026 | 1,1 % (nur Vanilla) | 54,3 % alle · 80,7 % Top 1000 · 83,4 % Decks | 54,3 % | M2: neues Messwerkzeug, 7671 Forge-Merkmale, in den Decks fehlen 566 |
| 7.12.2026 | 16,6 % alle · 24,1 % Top 1000 · 34,1 % Decks | unverändert | 56,8 % | M3: neuer Kern, erste Effekte; Auslöser/Statics fehlen noch (häufigste Lücken) |
| 7.12.2026 | 47,1 % alle · 67,8 % Top 1000 · 91 % Top 100 · 100 % Decks | unverändert | 66,2 % | M4: Auslöser, Ersetzung, Layer, Schlüsselwörter, Kopien, Phasen |
| 7.12.2026 | 47,6 % alle · 68,5 % Top 1000 | unverändert | 66,5 % | Schaden als gleichzeitiges Ereignis mit Ersetzung und Verhinderung (614, 615, 616.1), Nebel, Ersetzungen in Effekten |
| 8.12.2026 | 56,2 % alle · 72,0 % Top 1000 · 55,1 % Top 5000 · 92 % Top 100 · 100 % Decks | unverändert | 69,7 % | M9-Pakete: Regenerieren, Sagas, Bemannen, verliehene Fähigkeiten, Kampf, Ausweich- und Auslöser-Schlüsselwörter, Affinität, Einberufen, Typ-Umwandeln, Abenteuer, Omen, eingeschränktes Mana, Exil bis zum Verlassen |
| 8.12.2026 | 61,6 % alle · 77,1 % Top 1000 · 62,0 % Top 5000 · 92 % Top 100 · 100 % Decks | unverändert | 73,2 % | „as … enters“ und Wählen (Typ, Farbe, Spieler, Karte), „wenn du das tust“, „für jeden …“, Kopien und Klone, Angriffs-/Wirk-Beschränkungen, Kostenerhöhung, „kann nicht neutralisiert werden“, Schadensschilde, „mit … ins Exil“, Einprägen, Ausgraben, Rückkauf, Entkommen, Rückprall, Kaskade, Domäne, Zugzählungen |
| 8.12.2026 | 67,5 % alle · 79,9 % Top 1000 · 66,9 % Top 5000 · 94 % Top 100 · 100 % Decks | unverändert | 76,9 % | verdeckte Karten, Branch, Würfeln, Münzwurf, Aufteilen (601.2d), Wahnsinn, kumulative Versorgung, Monarch, Aufstacheln, Amass, Zusatzzüge, Karte benennen (freie Eingabe), „kann nicht aktiviert werden“, Zustandsauslöser, Schaden in diesem Zug, Morbid, Party, Connive, Explore, Kontrolle als Layer 2, Blockier-Pflichten, MayLookAt, ChangeZone-Alternativen, verdeckt ins Exil, Spielerlaubnisse ohne Manakosten |
| 8.12.2026 | 71,8 % alle · 82,0 % Top 1000 · 70,5 % Top 5000 · 94 % Top 100 · 100 % Decks | unverändert | 79,8 % | Ninjutsu, Göttergabe, „Der Ring führt dich in Versuchung“, Wirkungsdauern zentral (`lasting()`), Fuzz-Werkzeug; Messung ehrlicher (Zahlen hinter Vergleichen, Schlüsselwort-Argumenten, Dauern) |
| 8.12.2026 | 70,3 % alle · 81,2 % Top 1000 · 69,2 % Top 5000 · 94 % Top 100 · 100 % Decks | unverändert | 78,7 % | Vorhersage, Planen, Monstrosität, Bolster, Power-up, Exhaust, „Marken auf eine gewählte Karte“, AtEOT für Animate/Pump/Zonenwechsel, Werwölfe, Tag und Nacht, Station, Hingabe, „stirbt sie, ins Exil“, Improvisieren, Blutdurst, Seelenwanderung, Aufleveln, zwei wählbare Zusatzkosten, Kombinieren, Sprint, Warp, Partner mit |
| 8.12.2026 | 73,5 % alle · 88,9 % Top 1000 · 74,4 % Top 5000 · 99 % Top 100 · 100 % Decks | unverändert | 80,7 % | Fuzz-Runden Seed 11–14 und ihre Funde (Seed 14: 0 Probleme in 30 Partien); Valid-Ausdrücke wie Forge zerlegt, Spieler-Eigenschaften; Phasing, „Lebenspunkte können sich nicht ändern“, Seedborn Muse, Marken verschieben, Ziele ändern, Hideaway, Erpressen, Starthand-Aktionen (Leylines), Urzas Länder, Hardened Scales, Reanimate, Zieh-Auslöser (Orcish Bowmasters), verdeckt umdrehen, Spielstein-/Marken-Ersetzungen (Doubling Season), Angriffskosten (Ghostly Prison), mehrfacher Kicker, Mana „kann nicht neutralisiert werden“ (Cavern of Souls) |
| 8.12.2026 | 74,1 % alle · 90,2 % Top 1000 · 75,1 % Top 5000 · 99 % Top 100 · 100 % Decks | unverändert | 81,0 % | Fähigkeitswörter als Bedingungen (Metalcraft, Threshold, Delirium, Revolt …), „nur während …“ (ActivationPhases), jeder Kreaturtyp (Maskwood Nexus), Handgröße, Leben statt Mana (Bolas's Citadel), Marken verschieben, Starthand-Aktionen |
| 8.12.2026 | 75,4 % alle · 93,3 % Top 1000 · 77,1 % Top 5000 · 100 % Top 100 · 100 % Decks | unverändert | 81,7 % | Spiel gewinnen (Thassa's Oracle), Split second, Krawall, Multikicker, Ersetzung beim Ziehen und Ausbaggern (Laboratory Maniac, Life from the Loam), Verewigen, Nachzeichnen, Fabrizieren, Mobilisieren, Entwickeln, Mana mit Wirkung beim Ausgeben (Path of Ancestry, Opal Palace), Ziehlimit (Narset), aus dem Kampf entfernen, statische Forge-Auslöser sofort, Fuzz Seed 15 |
| 8.12.2026 | 77,5 % alle · 95,1 % Top 1000 · 79,4 % Top 5000 · 100 % Top 100 · 100 % Decks | unverändert | 83,0 % | Zusatzkosten aus Statics (Terror of the Peaks), Schritte überspringen (Necropotence), Offspring, Myriad, Firebending, Encore, Transmute, Escalate, Umbra armor, Strive, Replicate, Miracle, Sunburst, Fading, Scavenge, Squad, Lernen, Kreaturenzauber mit eigenen Kosten, Modi einmal pro Spiel/Zug, „Zauber, der … als Ziel hat“, Wirken aus fremden Friedhöfen per Ziel, Fuzz Seed 16–18; Messung liest mehr Valid-Parameter |
| 9.12.2026 | 78,5 % alle · 97,2 % Top 1000 · 81,4 % Top 5000 · 100 % Top 100 · 100 % Decks | unverändert | 83,7 % | Manafähigkeiten mit anderen Kosten (Altäre, Lion's Eye Diamond), Chrome Mox, Discover, Gift, Spree, ResolvedLimit, ChooseEach, ForgetOnCast, verschiedene Manawerte als Ziele, Tainted Pact, Breach the Multiverse, je eine Karte pro Typ suchen (Krosan Verge), Stärke/Widerstand vertauschen (613.4d), Fuzz Seed 19–21 |
| 10.12.2026 | 80,2 % alle · 98,1 % Top 1000 · 82,9 % Top 5000 · 100 % Top 100 · 100 % Decks | unverändert | 84,7 % | Manifestieren/Verhüllen, Spark Double, Erschöpfen, Arena of Glory, Spleißen, mehrere Kreaturen blocken, Verluste, Kampfschrei, Nachleben, Plage, Aufnehmen, Ruhm, Entthronen, Nahkampf, Training, Jobwahl, Ausbeuten, Verstärkung, Entfesseln, Verschlingen, Fusion, Einbalsamieren, Umkonfigurieren, Prototyp, Harmonisieren, Flicker-Fix, Fuzz Seed 22–26 |
| 10.12.2026 | 81,7 % alle · 100 % Top 1000 · 85,8 % Top 5000 · 100 % Top 100 · 100 % Decks | unverändert | 85,7 % | Smoke-Werkzeug und seine Funde (X-Ziele, Mehrfachbonus, Affinität, Hybridkosten {2/B}, Phyrexian-Mana bezahlt zuerst mit Mana), Schlüsselwortmarken (122.1b), Animate Dead, Spielerschutz, Opposition Agent, Aven Mindcensor, Aufstieg, Spektakel, Einberufen-Bezug, Ausdauer, Compleated, überschüssiger Schaden, wiederholbare Modi, Pflichtkosten (Dark Depths), Crawlspace, Sakashima, Rings of Brighthearth, Coveted Jewel, Fuzz Seed 27–29 |
| 10.12.2026 | 82,9 % alle · 100 % Top 1000 · 87,7 % Top 5000 · 100 % Top 100 · 100 % Decks | unverändert | 86,6 % | Phantasmal Image, Final Fortune, Hexproof von Eigenschaften, Earthbend, Impending, EffectOwner, Platinum Angel, Fähigkeiten anderer Karten (Marvin), Auslöser abschalten (Torpor Orb), verdeckt mit Einsicht (Scroll Rack), Marken-Ersetzung nach Verursacher, Panharmonicon für jeden Modus, Mana-/Mill-/Proliferate-Ersetzung, Quelle wählen, Blockergrenzen, Verteidiger greifen an, Kampfschaden nach Widerstand, Leistung (readOnly), Fuzz Seed 31–32 |
| 10.12.2026 | 84,6 % alle · 100 % Top 1000 · 88,9 % Top 5000 · 100 % Top 100 · 100 % Decks | unverändert | 87,7 % | Homeward Path, Morophon, Damping Sphere, Sting, Ziele mit gleichem Kreaturtyp/Beherrscher, Blitz, Mayhem, Sneak, Waterbend, Academy Rector, Rampage, Support, Manifest dread, zweite Hauptphase, Cipher, Graft, Conspire, „whenever you attack a player“, Verbrechen, OneOff-Auslöser, untapYType, MustBlock, gleiche Namen, Blight, DamageYou, For Mirrodin!, Ravenous, Jump-start, Reinforce, Tribute, Fuzz Seed 33–37 |
| 18.12.2026 | 86,0 % alle · 100 % Top 1000 · 90,5 % Top 5000 · 100 % Top 100 · 100 % Decks | unverändert | 88,8 % | Statiken außerhalb des Schlachtfelds, Hellsicht als Ereignis/Ersetzung, verliehene Alternativkosten und Zauber-Schlüsselwörter, UnspentMana, Suspend ohne Manakosten, MayPlayDontGrantZonePermissions, PutCounter-/ChangeZone-Bausteine, Airbend |
