// Keyword abilities that Forge builds from K: lines (702). Their abilities are addressed by the key 'K:<keyword>'
// (paramsOf in ability.js), so stack objects stay plain JSON.
import { support } from './forge/registry.js';
import { params } from './forge/parse.js';

const tail = args => args.slice(1).join(':');

/** Forge params of the ability a keyword stands for, or null. */
export function kwParams(kw) {
  const [name, ...args] = kw.split(':');
  if (name === 'Reconfigure' && kw.endsWith('#unattach')) // 702.151a: the second ability, "unattach it"
    return { AB: 'Unattach', Cost: args[0].replace('#unattach', ''), Defined: 'Self', SorcerySpeed: 'True', IsPresent: 'Card.Self+AttachedTo Creature', SpellDescription: `Umkonfigurieren ${args[0].replace('#unattach', '')}: lösen` };
  switch (name) {
    case 'Equip': // 702.6a
      return { AB: 'Attach', Cost: args[0], ValidTgts: args[1] || 'Creature.YouCtrl', SorcerySpeed: 'True', Equip: 'True', SpellDescription: `Ausrüsten ${args[0]}` };
    case 'Fortify': // 702.67a
      return { AB: 'Attach', Cost: args[0], ValidTgts: 'Land.YouCtrl', SorcerySpeed: 'True', SpellDescription: `Befestigen ${args[0]}` };
    case 'MutateTarget': // 702.140a; shortcut: "the same owner as this spell" as YouOwn (the caster), upgrade for casting an opponent's card
      return { SP: 'Mutate', ValidTgts: 'Creature.nonHuman+YouOwn', TgtPrompt: 'Nicht-Mensch-Kreatur, auf die sie mutiert', SpellDescription: 'Mutieren' };
    case 'Enchant': // 702.5a, 303.4a
      return { SP: 'Attach', ValidTgts: args[0] || 'Creature', ...(/inZoneGraveyard/.test(args[0]) && { TgtZone: 'Graveyard' }), SpellDescription: `Verzaubert: ${tail(args) || args[0]}` }; // "enchant creature card in a graveyard"
    case 'Cycling': // 702.29a
      return { AB: 'Draw', Cost: `${args[0]} Discard<1/CARDNAME>`, ActivationZone: 'Hand', Cycling: 'True', SpellDescription: `Umwandeln ${args[0]}` };
    case 'Reinforce': // 702.77a: "Reinforce N—[cost], discard this card: put N +1/+1 counters on target creature"
      return { AB: 'PutCounter', Cost: `${args[1]} Discard<1/CARDNAME>`, ActivationZone: 'Hand', ValidTgts: 'Creature', CounterType: 'P1P1', CounterNum: args[0], SpellDescription: `Verstärken ${args[0]} – ${args[1]}` };
    case 'TypeCycling': { // 702.29e: search for a card of the type instead of drawing
      const type = args[0] === 'Basic' ? 'Land.Basic' : args[0].includes('.') ? args[0] : `Card.${args[0]}`;
      return { AB: 'ChangeZone', Cost: `${args[1]} Discard<1/CARDNAME>`, ActivationZone: 'Hand', Cycling: 'True', Origin: 'Library', Destination: 'Hand', ChangeType: type, ChangeNum: '1',
        SpellDescription: `${args[0]}-Umwandeln ${args[1]}` };
    }
    case 'Craft': // 702.167a: exile it and the materials (permanents you control and/or cards in your graveyard), return it transformed
      return { AB: 'ChangeZone', Cost: `${args[0]} Exile<1/CARDNAME>`, SorcerySpeed: 'True', Defined: 'CorrectedSelf', Origin: 'Exile', Destination: 'Battlefield', Transformed: 'True', Craft: 'True',
        SpellDescription: `Fertigen: ${args[1] || args[0]}` };
    case 'Unearth': // 702.84a: back with haste, exiled at the next end step or when it would leave (zone.js, zones.js)
      return { AB: 'ChangeZone', Cost: args[0], ActivationZone: 'Graveyard', SorcerySpeed: 'True', Defined: 'Self', Origin: 'Graveyard', Destination: 'Battlefield', Unearth: 'True',
        SpellDescription: `Ausgraben ${args[0]}` };
    case 'Crew': // 702.122a: tap untapped creatures with total power N: it becomes an artifact creature until end of turn
      return { AB: 'Animate', Cost: `Crew<${args[0]}>`, Defined: 'Self', Types: 'Artifact,Creature', SpellDescription: `Bemannen ${args[0]}` };
    case 'Saddle': // 702.171a: tap other untapped creatures with total power N: it becomes saddled until end of turn, as a sorcery
      return { AB: 'BecomeSaddled', Cost: `Saddle<${args[0]}>`, Defined: 'Self', SorcerySpeed: 'True', SpellDescription: `Satteln ${args[0]}` };
    case 'Eternalize': // 702.129a: a token copy, a 4/4 black Zombie with no mana cost
      return { AB: 'CopyPermanent', Cost: `${args[0]} ExileFromGrave<1/CARDNAME>`, ActivationZone: 'Graveyard', SorcerySpeed: 'True', Defined: 'Self',
        SetColor: 'Black', SetCreatureTypes: 'Zombie', SetPower: '4', SetToughness: '4', RemoveCost: 'True', Eternalize: 'True', SpellDescription: `Verewigen ${args[0]}` };
    case 'Embalm': // 702.128a: a token copy that's a white Zombie in addition, with no mana cost
      return { AB: 'CopyPermanent', Cost: `${args[0]} ExileFromGrave<1/CARDNAME>`, ActivationZone: 'Graveyard', SorcerySpeed: 'True', Defined: 'Self',
        SetColor: 'White', AddTypes: 'Zombie', RemoveCost: 'True', Embalmed: 'True', Embalm: 'True', SpellDescription: `Einbalsamieren ${args[0]}` };
    case 'Reconfigure': // 702.151a: attach to target creature you control, as a sorcery
      return { AB: 'Attach', Cost: args[0], ValidTgts: 'Creature.YouCtrl+Other', SorcerySpeed: 'True', SpellDescription: `Umkonfigurieren ${args[0]}: anlegen` };
    case 'Outlast': // 702.107a: [cost], {T}: put a +1/+1 counter on this, as a sorcery
      return { AB: 'PutCounter', Cost: `${args[0]} T`, Defined: 'Self', CounterType: 'P1P1', CounterNum: '1', SorcerySpeed: 'True', Outlast: 'True', SpellDescription: `Ausdauer ${args[0]}` };
    case 'Level up': // 702.87a: put a level counter on this, as a sorcery
      return { AB: 'PutCounter', Cost: args[0], Defined: 'Self', CounterType: 'LEVEL', CounterNum: '1', SorcerySpeed: 'True', SpellDescription: `Aufleveln ${args[0]}` };
    case 'Ninjutsu': // 702.49a: return an unblocked attacker you control to hand: put this onto the battlefield tapped and attacking
      return { AB: 'ChangeZone', Cost: `${args[0]} Return<1/Creature.attacking+unblocked+YouCtrl/ungeblockter Angreifer>`, ActivationZone: 'Hand',
        Defined: 'Self', Origin: 'Hand', Destination: 'Battlefield', Tapped: 'True', Ninjutsu: 'True', SpellDescription: `Ninjutsu ${args[0]}` };
    case 'Class': // 717.2a: "[Cost]: This Class's level becomes N. Activate only if this Class is level N-1 and only as a sorcery"
      return { AB: 'ClassLevelUp', Cost: args[1], SorcerySpeed: 'True', ClassLevelUp: args[0], SpellDescription: `Stufe ${args[0]}` };
    case 'Station': // 702.184a: tap another untapped creature you control: charge counters equal to its power, as a sorcery
      return { AB: 'PutCounter', Cost: 'tapXType<1/Creature.Other+YouCtrl/eine andere ungetappte Kreatur>', Defined: 'Self', CounterType: 'CHARGE', Station: 'True', SorcerySpeed: 'True',
        SpellDescription: 'Station' };
    case 'Transmute': // 702.53a: discard this: search for a card with the same mana value, as a sorcery
      return { AB: 'ChangeZone', Cost: `${args[0]} Discard<1/CARDNAME>`, ActivationZone: 'Hand', SorcerySpeed: 'True', Origin: 'Library', Destination: 'Hand',
        ChangeType: 'Card.cmcEQTransmuteX', ChangeNum: '1', SpellDescription: `Transmutieren ${args[0]}` };
    case 'Transfigure': // 702.71a: sacrifice this: search for a creature card with the same mana value, onto the battlefield, as a sorcery
      return { AB: 'ChangeZone', Cost: `${args[0]} Sac<1/CARDNAME>`, SorcerySpeed: 'True', Origin: 'Library', Destination: 'Battlefield',
        ChangeType: 'Creature.cmcEQTransfigureX', ChangeNum: '1', SpellDescription: `Umgestalten ${args[0]}` };
    case 'Encore': // 702.141a
      return { AB: 'Encore', Cost: `${args[0]} ExileFromGrave<1/CARDNAME>`, ActivationZone: 'Graveyard', SorcerySpeed: 'True', SpellDescription: `Zugabe ${args[0]}` };
    case 'Scavenge': // 702.97a: exile this from your graveyard: +1/+1 counters equal to its power on target creature, as a sorcery
      return { AB: 'PutCounter', Cost: `${args[0]} ExileFromGrave<1/CARDNAME>`, ActivationZone: 'Graveyard', SorcerySpeed: 'True', ValidTgts: 'Creature', CounterType: 'P1P1',
        CounterNum: 'ScavengeX', SpellDescription: `Ausschlachten ${args[0]}` };
    default: return null;
  }
}
const KW_SVARS = { Transmute: { TransmuteX: 'Count$CardManaCost' }, Transfigure: { TransfigureX: 'Count$CardManaCost' }, Scavenge: { ScavengeX: 'Count$CardPower' } };

/** 717.2a: "as long as this Class is level N or greater, it has [abilities]": one Continuous static per class level bar. */
export const classStatics = face => (face.classStatics ??= [...face.keywords.filter(k => k.startsWith('Class:'))
  .map(k => { const [, n, , ...rest] = k.split(':'); return { Mode: 'Continuous', AffectedDefined: 'Self', ClassLevel: n, ...params(rest.join(':')) }; }),
  ...face.keywords.filter(k => k === 'Living metal').slice(0, 1).map(() => ({ Mode: 'Continuous', AffectedDefined: 'Self', AddType: 'Artifact & Creature', PlayerTurn: 'True' }))]); // 702.161a; shortcut: printed only, not granted

/** Keyword abilities that are activated abilities of a card in a zone: [{ab, params}]. */
export const kwActivated = (keywords, zone) => keywords.flatMap(k => (k.startsWith('Reconfigure:') ? [k, `${k}#unattach`] : [k])).map(k => ({ ab: `K:${k}`, params: kwParams(k), svars: KW_SVARS[k.split(':')[0]] }))
  .filter(x => x.params?.AB && (x.params.ActivationZone ? x.params.ActivationZone.toLowerCase() === zone : zone === 'battlefield'));

/** Alternative costs from keywords (118.9): [{alt, cost, zone}]. Flashback is cast from the graveyard (702.34a). */
export function kwAltCosts(keywords) {
  const out = [];
  for (const k of keywords) {
    const [name, raw] = k.split(':'), cost = raw?.replace(/\bCardManaCost\b/, '').trim(), withManaCost = !raw || /\bCardManaCost\b/.test(raw); // granted: "flashback cost equal to its mana cost" (Snapcaster), "mana cost plus …" (Underworld Breach)
    if (name === 'Flashback') out.push({ alt: 'Flashback', cost, zone: 'graveyard', label: 'Rückblende', withManaCost });
    if (name === 'Overload') out.push({ alt: 'Overload', cost, zone: 'hand', label: 'Überladen' }); // 702.96a
    if (name === 'Evoke') out.push({ alt: 'Evoke', cost, zone: 'hand', label: 'Herbeirufen' }); // 702.74a
    if (['Morph', 'Megamorph', 'Disguise'].includes(name)) out.push({ alt: name, cost: '3', zone: 'hand', label: 'verdeckt', faceDown: true }); // 702.37c, 702.168a
    if (name === 'Escape') out.push({ alt: 'Escape', cost, zone: 'graveyard', label: 'Entkommen', withManaCost }); // 702.138a
    if (name === 'Dash') out.push({ alt: 'Dash', cost, label: 'Sprint' }); // 702.109a
    if (name === 'Mayhem' && cost) out.push({ alt: 'Mayhem', cost, zone: 'graveyard', label: 'Chaos' }); // 702.187b: only if discarded this turn (game.js castable)
    if (name === 'Sneak') out.push({ alt: 'Sneak', cost: `${k.slice(6)} Return<1/Creature.attacking+unblocked+YouCtrl/ungeblockter Angreifer>`, label: 'Schleichen' }); // 702.190a
    if (name === 'Offering') out.push({ alt: 'Offering', cost: '', label: `${raw}-Opfergabe`, withManaCost: true, offering: raw }); // 702.48a: sacrifice one, pay the difference, any time you could cast an instant (game.js)
    if (name === 'Surge') out.push({ alt: 'Surge', cost, label: 'Woge' }); // 702.117a (another spell cast this turn: game.js)
    if (name === 'Prowl') out.push({ alt: 'Prowl', cost, label: 'Herumtreiben' }); // 702.76a (if a creature sharing a type dealt combat damage to a player: game.js)
    if (name === 'Web-slinging') out.push({ alt: 'Web-slinging', cost: `${cost} Return<1/Creature.tapped+YouCtrl/getappte Kreatur>`, label: 'Netzschwingen' }); // 702.188a
    if (name === 'Blitz') out.push({ alt: 'Blitz', cost: k.slice(6), label: 'Blitz' }); // 702.152a
    if (name === 'Bestow') out.push({ alt: 'Bestow', cost, label: 'Göttergabe', ab: 'K:Enchant:Creature' }); // 702.103a: cast as an Aura spell (702.103b)
    if (name === 'Mutate') out.push({ alt: 'Mutate', cost: k.slice(7), label: 'Mutieren', ab: 'K:MutateTarget' }); // 702.140a: a mutating creature spell with a target
    if (name === 'Beam me up') out.push({ alt: 'Beam me up', cost: `${cost} Return<1/Creature.YouCtrl/eigene Kreatur>`, zone: 'graveyard', label: 'Hochbeamen' }); // 702.196a; shortcut: "can't be beamed up" (702.196b) is not checked
    if (name === 'Harmonize') out.push({ alt: 'Harmonize', cost, zone: 'graveyard', label: 'Harmonisieren' }); // 702.180a
    if (name === 'Prototype') out.push({ alt: 'Prototype', cost, label: 'als Prototyp' }); // 718.3a
    if (name === 'Warp') out.push({ alt: 'Warp', cost, label: 'Warp' }); // 702.185a
    if (name === 'Impending') out.push({ alt: 'Impending', cost: k.split(':')[2], label: `drohend (${cost} Zeitmarken)` }); // 702.176a: "Impending N:cost"
    if (name === 'Freerunning') out.push({ alt: 'Freerunning', cost, label: 'Freerunning' }); // 702.173a (if an Assassin or your commander dealt combat damage to a player this turn: game.js)
    if (name === 'Awaken') out.push({ alt: 'Awaken', cost: k.split(':')[2], label: `Erwecken ${cost}` }); // 702.113a: "Awaken N:cost" (extra target and effect: game.js, treeOf)
    if (name === 'Emerge') out.push({ alt: 'Emerge', cost, label: 'Auftauchen', emerge: k.split(':')[2] || 'Creature' }); // 702.119a: sacrifice a creature, the cost is reduced by its mana value (game.js)
    if (name === 'Spectacle') out.push({ alt: 'Spectacle', cost, label: 'Spektakel' }); // 702.137a (if an opponent lost life this turn: game.js)
    if (name === 'More Than Meets the Eye') out.push({ alt: name, cost, label: 'Umgewandelt', face: 1 }); // 702.162a: cast converted (701.28)
    if (name === 'Disturb') out.push({ alt: 'Disturb', cost, zone: 'graveyard', label: 'Heimsuchen', face: 1 }); // 702.146a: transformed, from your graveyard
    if (name === 'Foretell') out.push({ alt: 'Foretell', cost, zone: 'exile', label: 'vorhergesagt' }); // 702.143a: from exile, on a later turn
    if (name === 'Plot') out.push({ alt: 'Plot', cost: '0', zone: 'exile', label: 'geplant, ohne Manakosten' }); // 702.170d
    // 702.81a: cast from the graveyard by discarding a land in addition; shortcut: handled as an alternative cost (not combinable with one)
    if (name === 'Retrace') out.push({ alt: 'Retrace', cost: 'Discard<1/Land>', zone: 'graveyard', label: 'Nachzeichnen', withManaCost: true });
    if (name === 'Jump-start') out.push({ alt: 'Jump-start', cost: 'Discard<1/Card>', zone: 'graveyard', label: 'Starthilfe', withManaCost: true }); // 702.133a: exiled afterwards (zones.js)
    if (name === 'Miracle') out.push({ alt: 'Miracle', cost, zone: 'miracle', label: 'Wunder' }); // 702.94a: only while its trigger resolves
    if (name === 'Madness') out.push({ alt: 'Madness', cost, zone: 'madness', label: 'Wahnsinn' }); // 702.35a: only while its trigger resolves (no such zone, so never offered as an action)
  }
  return out;
}

/** 702.37e, 702.168d: what a face-down permanent's real face lets it be turned face up for: {cost, mega} or null. */
export function unmorphCost(keywords) {
  for (const k of keywords) { const [name, cost] = k.split(':'); if (['Morph', 'Megamorph', 'Disguise'].includes(name)) return { cost, mega: name === 'Megamorph' }; }
  return null;
}

/** Optional additional costs (601.2b): kicker (702.33a), buyback (702.27a), offspring (702.175a): [{cost, flag, label}]. */
export const kickers = keywords => keywords.flatMap(k => {
  const [name, cost] = k.split(':');
  if (name === 'Bargain') return [{ cost: 'Sac<1/Artifact,Enchantment,Card.token/Artefakt, Verzauberung oder Spielstein>', flag: 'bargained', label: 'Verhandeln', prompt: 'Verhandeln: ein Artefakt, eine Verzauberung oder einen Spielstein opfern?', default: false }]; // 702.166a
  if (name === 'Conspire') return [{ cost: 'tapXType<2/Creature.untapped+YouCtrl+sharesColorWith/Kreaturen, die eine Farbe mit ihm teilen>', flag: 'conspired', label: 'Verschwörung', prompt: 'Verschwörung: zwei ungetappte Kreaturen tappen, die eine Farbe mit dem Zauber teilen?', default: false }]; // 702.78a
  if (name === 'Teamwork') return [{ cost: `tapXType<1+/Creature.untapped+YouCtrl+withTotalPowerGE${cost}/Kreaturen mit Gesamtstärke ${cost} oder mehr>`, flag: 'teamwork', label: `Teamwork ${cost}`, prompt: `Teamwork ${cost}: Kreaturen mit zusammen Stärke ${cost} oder mehr tappen?`, default: false }]; // 702.194a
  if (name === 'Casualty' && cost === 'X') return [{ cost: 'Sac<1/Creature/Kreatur>', flag: 'casualty', label: 'Verluste X', prompt: 'Verluste X: eine Kreatur opfern (X ist ihre Stärke)?', default: false }]; // Ob Nixilis, the Adversary: any creature, X its power
  if (name === 'Casualty' && /^\d+$/.test(cost)) return [{ cost: `Sac<1/Creature.powerGE${cost}/Kreatur mit Stärke ${cost} oder mehr>`, flag: 'casualty', label: `Verluste ${cost}`, prompt: `Verluste ${cost}: eine Kreatur mit Stärke ${cost} oder mehr opfern?`, default: false }]; // 702.153a: a real choice, so not by default
  return name === 'Kicker' ? k.slice(7).split(':').map((c, i) => ({ cost: c, flag: 'kicked', n: i + 1, label: 'Kicker' })) : name === 'Buyback' ? [{ cost, flag: 'buyback', label: 'Rückkauf' }] : name === 'Offspring' ? [{ cost, flag: 'offspring', label: 'Nachkommen' }] : [];
});

/** Triggered abilities of keywords handled here (Echo 702.30a, Evoke 702.74a …): one or a list. Same shape as keywordTriggers in triggers.js. */
export function kwTriggers(k) {
  const [name, ...args] = k.split(':');
  if (name === 'Evoke') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self+evoked', Execute: 'EvokeSac' },
    svars: { EvokeSac: 'DB$ Sacrifice | Defined$ Self' } };
  if (name === 'Mentor') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'MentorCounter' }, // 702.134a
    svars: { MentorCounter: 'DB$ PutCounter | ValidTgts$ Creature.attacking+powerLTMentorX | CounterType$ P1P1 | CounterNum$ 1', MentorX: 'Count$CardPower' } };
  if (name === 'Echo') return { t: { Mode: 'Phase', Phase: 'Upkeep', ValidPlayer: 'You', TriggerZones: 'Battlefield', IsPresent: 'Card.Self+echoDue', Execute: 'EchoPay' },
    svars: { EchoPay: `DB$ Sacrifice | Defined$ Self | UnlessCost$ ${args[0]} | UnlessPayer$ You | SubAbility$ EchoDone`, EchoDone: 'DB$ EchoPaid' } };
  if (name === 'Gift') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self+PromisedGift', Execute: 'GiftAbility' }, svars: {} }; // 702.174b; instants and sorceries: game.js
  if (name === 'Haunt') { // 702.55: exiled haunting a creature; "when the creature it haunts dies" works from exile (702.55c)
    const svars = { HauntExile: 'DB$ Haunt | ValidTgts$ Creature | TgtPrompt$ Kreatur, die heimgesucht wird' };
    const dies = { t: { Mode: 'ChangesZone', Origin: 'Battlefield', Destination: 'Graveyard', ValidCard: 'Creature.HauntedBy', TriggerZones: 'Exile', Execute: args[0] }, svars };
    const spell = { t: { Mode: 'ChangesZone', Origin: 'Stack', Destination: 'Graveyard', ValidCard: 'Instant.Self,Sorcery.Self', TriggerZones: 'Graveyard', Execute: 'HauntExile' }, svars }; // shortcut: also when the spell is countered, not only during its resolution
    const perm = [{ t: { Mode: 'ChangesZone', Origin: 'Battlefield', Destination: 'Graveyard', ValidCard: 'Card.Self', Execute: 'HauntExile' }, svars },
      { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', Execute: args[0] }, svars }]; // "when this creature enters or the creature it haunts dies"
    return [spell, ...perm, dies]; // instants and sorceries never enter the battlefield
  }
  if (name === 'Madness') return { t: { Mode: 'Discarded', ValidCard: 'Card.Self', TriggerZones: 'Exile', Execute: 'MadnessCast' }, svars: { MadnessCast: 'DB$ MadnessCast' } }; // 702.35a
  if (name === 'Cumulative upkeep') return { t: { Mode: 'Phase', Phase: 'Upkeep', ValidPlayer: 'You', TriggerZones: 'Battlefield', Execute: 'CumUpkeep' }, // 702.24a
    svars: { CumUpkeep: `DB$ CumulativeUpkeep | UpkeepCost$ ${args[0]}` } };
  if (name === 'Suspend') return [{ t: { Mode: 'Phase', Phase: 'Upkeep', ValidPlayer: 'You', TriggerZones: 'Exile', IsPresent: 'Card.Self+counters_GE1_TIME', PresentZone: 'Exile', Execute: 'SuspendTick' }, // 702.62a
    svars: { SuspendTick: 'DB$ RemoveCounter | Defined$ Self | CounterType$ TIME | CounterNum$ 1' } },
  { t: { Mode: 'CounterRemoved', ValidCard: 'Card.Self', CounterType: 'TIME', NewCounterAmount: '0', TriggerZones: 'Exile', Execute: 'SuspendCast' }, // 702.62b: also when another effect removes it (Jhoira's Timebug)
    svars: { SuspendCast: 'DB$ Play | Defined$ Self | WithoutManaCost$ True | Optional$ True | Suspended$ True | ConditionPresent$ Card.Self | ConditionZone$ Exile' } }];
  const n = args[0] || 1;
  if (name === 'Increment') return { t: { Mode: 'SpellCast', ValidActivatingPlayer: 'You', TriggerZones: 'Battlefield', Execute: 'IncrementPut', CheckSVar: 'IncrementSpent', SVarCompare: 'GTIncrementMin' }, // 702.191a: more mana spent than its power or toughness
    svars: { IncrementPut: 'DB$ PutCounter | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1', IncrementSpent: 'TriggeredCard$CastTotalManaSpent', IncrementMin: 'Count$CardPower/LimitMax.IncrementTough', IncrementTough: 'Count$CardToughness' } };
  if (name === 'Extort') return { t: { Mode: 'SpellCast', ValidActivatingPlayer: 'You', TriggerZones: 'Battlefield', Execute: 'ExtortDrain' }, // 702.101a
    svars: { ExtortDrain: 'AB$ LoseLife | Cost$ WB | Defined$ Opponent | LifeAmount$ 1 | SubAbility$ ExtortGain | SpellDescription$ Erpressen: jeder Gegner verliert 1 Leben, du erhältst so viel', ExtortGain: 'DB$ GainLife | Defined$ You | LifeAmount$ ExtortX', ExtortX: 'Count$Amount' } };
  if (name === 'Hideaway') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', Execute: 'HideawayDig' }, // 702.75a
    svars: { HideawayDig: `DB$ Dig | Defined$ You | DigNum$ ${n} | DestinationZone$ Exile | ExileFaceDown$ True | RestRandomOrder$ True` } };
  if (name === 'Exalted') return { t: { Mode: 'Attacks', ValidCard: 'Creature.YouCtrl', Alone: 'True', TriggerZones: 'Battlefield', Execute: 'ExaltedPump' }, // 702.83a
    svars: { ExaltedPump: 'DB$ Pump | Defined$ TriggeredAttacker | NumAtt$ +1 | NumDef$ +1' } };
  if (name === 'Graft') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Creature.Other', TriggerZones: 'Battlefield', OptionalDecider: 'You', IsPresent: 'Card.Self+counters_GE1_P1P1', Execute: 'GraftMove' }, // 702.58a
    svars: { GraftMove: 'DB$ MoveCounter | Source$ Self | Defined$ TriggeredCard | CounterType$ P1P1 | CounterNum$ 1' } };
  if (name === 'Rampage') return { t: { Mode: 'AttackerBlocked', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'RampagePump' }, // 702.23a: +N/+N for each blocker beyond the first
    svars: { RampagePump: 'DB$ Pump | Defined$ Self | NumAtt$ +X | NumDef$ +X', X: `Count$Valid Creature.blockingSource/Minus.1/Times.${n}` } };
  if (name === 'Bushido') { const svars = { BushidoPump: `DB$ Pump | Defined$ Self | NumAtt$ +${n} | NumDef$ +${n}` }; // 702.45a
    return [{ t: { Mode: 'Blocks', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'BushidoPump' }, svars },
      { t: { Mode: 'AttackerBlocked', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'BushidoPump' }, svars }]; }
  if (name === 'Partner with') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', Execute: 'PartnerSearch' }, // 702.124j
    svars: { PartnerSearch: 'DB$ ChangeZone | ValidTgts$ Player | Origin$ Library | Destination$ Hand | ChangeType$ Card.PartnerOfSource | ChangeNum$ 1 | IsCurse$ False' } };
  if (name === 'Soulbond') return [ // 702.95a
    { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', IsPresent: 'Creature.Other+YouCtrl+!Paired', Execute: 'SoulbondSelf' }, svars: { SoulbondSelf: 'DB$ Bond | Defined$ TriggeredCard | ValidCards$ Creature.Other+YouCtrl+!Paired' } },
    { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Creature.Other+YouCtrl', TriggerZones: 'Battlefield', IsPresent: 'Card.Self+!Paired', Execute: 'SoulbondOther' }, svars: { SoulbondOther: 'DB$ Bond | Defined$ TriggeredCard | ValidCards$ Creature.Self+!Paired' } }];
  if (name === 'Soulshift') return { t: { Mode: 'ChangesZone', Origin: 'Battlefield', Destination: 'Graveyard', ValidCard: 'Card.Self', OptionalDecider: 'You', Execute: 'SoulshiftReturn' }, // 702.46a
    svars: { SoulshiftReturn: `DB$ ChangeZone | Origin$ Graveyard | Destination$ Hand | ValidTgts$ Spirit.YouOwn+cmcLE${n} | TgtPrompt$ Geist aus deinem Friedhof` } };
  if (name === 'Decayed') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'DecayedDelay' }, // 702.147a; "can't block" is in canBlock
    svars: { DecayedDelay: 'DB$ DelayedTrigger | Mode$ Phase | Phase$ EndCombat | ValidPlayer$ Player | RememberObjects$ Self | Execute$ DecayedSac', DecayedSac: 'DB$ SacrificeAll | Defined$ DelayTriggerRemembered' } };
  if (name === 'Recover') return { t: { Mode: 'ChangesZone', Origin: 'Battlefield', Destination: 'Graveyard', ValidCard: 'Creature.YouOwn', TriggerZones: 'Graveyard', Execute: 'RecoverExile' }, // 702.59a: pay to return it, otherwise exile it
    svars: { RecoverExile: `DB$ ChangeZone | Defined$ Self | Origin$ Graveyard | Destination$ Exile | UnlessCost$ ${args.join(':')} | UnlessPayer$ You | UnlessResolveSubs$ WhenPaid | SubAbility$ RecoverReturn`, RecoverReturn: 'DB$ ChangeZone | Defined$ Self | Origin$ Graveyard | Destination$ Hand' } };
  if (name === 'Provoke') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'ProvokeBlock', OptionalDecider: 'You' }, // 702.39a
    svars: { ProvokeBlock: 'DB$ MustBlock | ValidTgts$ Creature.DefenderCtrl | TgtPrompt$ Kreatur des verteidigenden Spielers | DefinedAttacker$ Self | SubAbility$ ProvokeUntap', ProvokeUntap: 'DB$ Untap | Defined$ Targeted' } };
  if (name === 'Annihilator') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'AnnihilatorSac' }, // 702.86a
    svars: { AnnihilatorSac: `DB$ Sacrifice | Defined$ TriggeredDefendingPlayer | SacValid$ Permanent | Amount$ ${n}` } };
  if (name === 'Flanking') return { t: { Mode: 'Blocks', ValidCard: 'Creature.withoutFlanking', ValidBlocked: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'FlankingPump' }, // 702.25a
    svars: { FlankingPump: 'DB$ Pump | Defined$ TriggeredBlocker | NumAtt$ -1 | NumDef$ -1' } };
  for (const [kw, type] of [['Persist', 'M1M1'], ['Undying', 'P1P1']]) if (name === kw) // 702.79a, 702.93a
    return { t: { Mode: 'ChangesZone', Origin: 'Battlefield', Destination: 'Graveyard', ValidCard: `Card.Self+counters_EQ0_${type}`, Execute: 'ReturnWithCounter' },
      svars: { ReturnWithCounter: `DB$ ChangeZone | Defined$ TriggeredNewCardLKICopy | Origin$ Graveyard | Destination$ Battlefield | WithCountersType$ ${type}` } };
  if (name === 'Ripple') return { t: { Mode: 'SpellCast', ValidCard: 'Card.Self', Execute: 'RippleDig', OptionalDecider: 'You' }, // 702.60a: you may reveal the top N
    svars: { RippleDig: `DB$ Dig | DigNum$ ${n} | Reveal$ True | ChangeNum$ All | ChangeValid$ Card.sameName | DestinationZone$ Exile | RememberChanged$ True | DestinationZone2$ Library | LibraryPosition2$ -1 | SubAbility$ RippleCast`,
      RippleCast: 'DB$ Play | Defined$ Remembered | ValidSA$ Spell | WithoutManaCost$ True | Optional$ True | Amount$ All | SubAbility$ RippleBottom',
      RippleBottom: 'DB$ ChangeZoneAll | ChangeType$ Card.IsRemembered | Origin$ Exile | Destination$ Library | LibraryPosition$ -1 | SubAbility$ RippleCleanup', RippleCleanup: 'DB$ Cleanup | ClearRemembered$ True' } };
  if (name === 'Cascade') return { t: { Mode: 'SpellCast', ValidCard: 'Card.Self', Execute: 'CascadeDig' }, // 702.85a
    svars: { CascadeDig: 'DB$ DigUntil | Defined$ You | Valid$ Card.nonLand+cmcLTCascadeX | FoundDestination$ Exile | RevealedDestination$ Exile | RememberFound$ True | SubAbility$ CascadeRepl',
      CascadeRepl: 'DB$ CascadeReplacements | SubAbility$ CascadeCast', // 614.1: "as you cascade" (Averna), after the last card is exiled
      CascadeCast: 'DB$ Play | Defined$ Remembered | WithoutManaCost$ True | Optional$ True | SubAbility$ CascadeBottom',
      CascadeBottom: 'DB$ ChangeZoneAll | ChangeType$ Card.ExiledWithSource | Origin$ Exile | Destination$ Library | LibraryPosition$ -1 | RandomOrder$ True', CascadeX: 'Count$CardManaCost' } };
  if (name === 'Tribute') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', IsPresent: 'Card.Self+!tributed', Execute: 'TrigNotTribute' }, svars: {} }; // 702.104b: "if tribute wasn't paid" (the card's own TrigNotTribute)
  if (name === 'For Mirrodin') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', Execute: 'RebelToken' }, // 702.163a
    svars: { RebelToken: 'DB$ Token | TokenScript$ r_2_2_rebel | RememberTokens$ True | SubAbility$ RebelAttach', RebelAttach: 'DB$ Attach | Defined$ Remembered' } };
  if (name === 'Ravenous') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', CheckSVar: 'RavenousX', SVarCompare: 'GE5', Execute: 'RavenousDraw' }, // 702.156a
    svars: { RavenousDraw: 'DB$ Draw | Defined$ You | NumCards$ 1', RavenousX: 'Count$xPaid' } };
  if (name === 'Champion') { // 702.72a: "sacrifice it unless you exile another [type] you control"; that card returns when it leaves the battlefield
    const type = k.split(':')[1].split(',').map(x => `${x}.Other+YouCtrl`).join(',');
    return [{ t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', Execute: 'ChampionExile' },
      svars: { ChampionExile: `DB$ ChangeZone | Origin$ Battlefield | Destination$ Exile | ChangeType$ ${type} | ChangeNum$ 1 | Hidden$ True | RememberChanged$ True | SubAbility$ ChampionNote`, ChampionNote: 'DB$ Championed | SubAbility$ ChampionSac',
        ChampionSac: 'DB$ Sacrifice | Defined$ Self | ConditionDefined$ Remembered | ConditionPresent$ Card | ConditionCompare$ EQ0' } },
    { t: { Mode: 'ChangesZone', Origin: 'Battlefield', Destination: 'Any', ValidCard: 'Card.Self', Execute: 'ChampionReturn' },
      svars: { ChampionReturn: 'DB$ ChangeZoneAll | ChangeType$ Card.ExiledWithSource | Origin$ Exile | Destination$ Battlefield' } }];
  }
  if (name === 'Enlist') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', Execute: 'EnlistTap' }, // 702.154a
    svars: { EnlistTap: 'DB$ Enlist | SubAbility$ EnlistPump', EnlistPump: 'DB$ Pump | Defined$ Self | NumAtt$ +EnlistX | ConditionDefined$ Remembered | ConditionPresent$ Card', EnlistX: 'Remembered$CardPower' } };
  if (name === 'Living Weapon') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', Execute: 'GermToken' }, // 702.92a
    svars: { GermToken: 'DB$ Token | TokenScript$ b_0_0_phyrexian_germ | RememberTokens$ True | SubAbility$ GermAttach', GermAttach: 'DB$ Attach | Defined$ Remembered' } };
  if (name === 'Modular') return { t: { Mode: 'ChangesZone', Origin: 'Battlefield', Destination: 'Graveyard', ValidCard: 'Card.Self', OptionalDecider: 'You', Execute: 'ModularMove' }, // 702.43a
    svars: { ModularMove: 'DB$ PutCounter | ValidTgts$ Artifact.Creature | TgtPrompt$ Artefaktkreatur | CounterType$ P1P1 | CounterNum$ ModularX', ModularX: 'TriggeredCard$CardCounters.P1P1' } };
  if (name === 'Impending') return { t: { Mode: 'Phase', Phase: 'End of Turn', ValidPlayer: 'You', TriggerZones: 'Battlefield', IsPresent: 'Card.Self+impending+counters_GE1_TIME', Execute: 'ImpendingTick' }, // 702.176a
    svars: { ImpendingTick: 'DB$ RemoveCounter | Defined$ Self | CounterType$ TIME | CounterNum$ 1' } };
  if (name === 'Vanishing') return { t: { Mode: 'Phase', Phase: 'Upkeep', ValidPlayer: 'You', TriggerZones: 'Battlefield', IsPresent: 'Card.Self+counters_GE1_TIME', Execute: 'VanishTick' }, // 702.63a
    // shortcut: "when the last time counter is removed, sacrifice it" is part of the upkeep trigger, like suspend
    svars: { VanishTick: 'DB$ RemoveCounter | Defined$ Self | CounterType$ TIME | CounterNum$ 1 | SubAbility$ VanishSac',
      VanishSac: 'DB$ Sacrifice | Defined$ Self | ConditionPresent$ Card.Self+counters_EQ0_TIME' } };
  if (name === 'Fabricate') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', Execute: 'FabricateChoice' }, // 702.123a
    svars: { FabricateChoice: 'DB$ GenericChoice | Defined$ You | Choices$ FabricateCounters,FabricateTokens',
      FabricateCounters: `DB$ PutCounter | Defined$ Self | CounterType$ P1P1 | CounterNum$ ${n} | SpellDescription$ ${n} +1/+1-Marke(n)`,
      FabricateTokens: `DB$ Token | TokenAmount$ ${n} | TokenScript$ c_1_1_a_servo | SpellDescription$ ${n} Servo-Spielstein(e)` } };
  if (name === 'Mobilize') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'MobilizeTokens' }, // 702.181a
    svars: { MobilizeTokens: `DB$ Token | TokenAmount$ ${n} | TokenScript$ r_1_1_warrior | TokenTapped$ True | TokenAttacking$ True | AtEOT$ Sacrifice` } };
  if (name === 'Evolve') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Creature.Other+YouCtrl+evolves', TriggerZones: 'Battlefield', Execute: 'EvolveCounter' }, // 702.100a
    svars: { EvolveCounter: 'DB$ PutCounter | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1 | Evolves$ True | ConditionDefined$ TriggeredCard | ConditionPresent$ Card.evolves' } }; // 702.100b: checked again
  if (name === 'Offspring') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self+offspring', Execute: 'OffspringCopy' }, // 702.175a
    svars: { OffspringCopy: 'DB$ CopyPermanent | Defined$ TriggeredCardLKICopy | SetPower$ 1 | SetToughness$ 1' } };
  if (name === 'Myriad') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'MyriadCopies' }, svars: { MyriadCopies: 'DB$ Myriad' } }; // 702.116a
  if (name === 'Firebending') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'FirebendingMana' }, // 702.189a
    svars: { FirebendingMana: `DB$ Mana | Defined$ You | CombatMana$ True | Produced$ R | Amount$ ${n}` } };
  if (name === 'Miracle') return { t: { Mode: 'Drawn', ValidCard: 'Card.Self', Number: '1', TriggerZones: 'Hand', Execute: 'MiracleCast' }, svars: { MiracleCast: 'DB$ MiracleCast' } }; // 702.94a
  if (name === 'Battle cry') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'BattleCryPump' }, // 702.91a
    svars: { BattleCryPump: 'DB$ PumpAll | ValidCards$ Creature.attacking+Other | NumAtt$ +1' } };
  if (name === 'Afterlife') return { t: { Mode: 'ChangesZone', Origin: 'Battlefield', Destination: 'Graveyard', ValidCard: 'Card.Self', Execute: 'AfterlifeTokens' }, // 702.135a
    svars: { AfterlifeTokens: `DB$ Token | TokenAmount$ ${n} | TokenScript$ wb_1_1_spirit_flying` } };
  if (name === 'Afflict') return { t: { Mode: 'AttackerBlocked', ValidCard: 'Card.Self', ValidBlocker: 'Creature', TriggerZones: 'Battlefield', Execute: 'AfflictLose' }, // 702.130a
    svars: { AfflictLose: `DB$ LoseLife | Defined$ TriggeredDefendingPlayer | LifeAmount$ ${n}` } };
  if (name === 'Poisonous') return { t: { Mode: 'DamageDone', ValidSource: 'Card.Self', ValidTarget: 'Player', CombatDamage: 'True', TriggerZones: 'Battlefield', Execute: 'PoisonousGive' }, // 702.70a
    svars: { PoisonousGive: `DB$ Poison | Defined$ TriggeredTarget | Num$ ${+args[0] || 1}` } };
  if (name === 'Ingest') return { t: { Mode: 'DamageDone', ValidSource: 'Card.Self', ValidTarget: 'Player', CombatDamage: 'True', TriggerZones: 'Battlefield', Execute: 'IngestExile' }, // 702.115a
    svars: { IngestExile: 'DB$ Dig | DigNum$ 1 | ChangeNum$ All | DestinationZone$ Exile | Defined$ TriggeredTarget' } };
  if (name === 'Renown') return { t: { Mode: 'DamageDone', ValidSource: 'Card.Self+notRenowned', ValidTarget: 'Player', CombatDamage: 'True', TriggerZones: 'Battlefield', Execute: 'RenownCounters' }, // 702.112a
    svars: { RenownCounters: `DB$ Renown | Num$ ${n}` } };
  if (name === 'Dethrone') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', Attacked: 'Player.withMostLife', TriggerZones: 'Battlefield', Execute: 'DethroneCounter' }, // 702.105a
    svars: { DethroneCounter: 'DB$ PutCounter | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1' } };
  if (name === 'Melee') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'MeleePump' }, // 702.121a
    svars: { MeleePump: 'DB$ Pump | Defined$ TriggeredAttackerLKICopy | NumAtt$ +MeleeX | NumDef$ +MeleeX', MeleeX: 'TriggeredPlayersDefenders$Amount' } };
  if (name === 'Training') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', IsPresent: 'Creature.attacking+Other+powerGTTrainingX', Execute: 'TrainingCounter' }, // 702.149a
    svars: { TrainingCounter: 'DB$ PutCounter | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1', TrainingX: 'Count$CardPower' } };
  if (name === 'Job select') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', Execute: 'JobHero' }, // 702.182a
    svars: { JobHero: 'DB$ Token | TokenScript$ c_1_1_hero | RememberTokens$ True | SubAbility$ JobAttach', JobAttach: 'DB$ Attach | Defined$ Remembered' } };
  if (name === 'Exploit') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', Execute: 'ExploitSac' }, // 702.110a
    svars: { ExploitSac: 'DB$ Sacrifice | SacValid$ Creature | Optional$ True | SacMessage$ Ausbeuten: eine Kreatur | Exploit$ True' } };
  if (name === 'Backup') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', Execute: 'BackupCounters' }, // 702.165a
    svars: { BackupCounters: `DB$ PutCounter | ValidTgts$ Creature | TgtPrompt$ Verstärkung: Zielkreatur | CounterType$ P1P1 | CounterNum$ ${n} | SubAbility$ BackupGrant`,
      BackupGrant: `DB$ Backup | Abilities$ ${args[1]} | ConditionDefined$ Targeted | ConditionPresent$ Card.Other` } };
  if (name === 'Conspire') return { t: { Mode: 'SpellCast', ValidCard: 'Card.Self+conspired', Execute: 'ConspireCopy' }, // 702.78a: "when you do, copy it"
    svars: { ConspireCopy: 'DB$ CopySpellAbility | Defined$ TriggeredSpellAbility | MayChooseTarget$ True' } };
  if (name === 'Demonstrate') return { t: { Mode: 'SpellCast', ValidCard: 'Card.Self', TriggerZones: 'Stack', Execute: 'DemoCopy' }, // 702.144a: you may copy it; if you do, an opponent you choose may copy it too
    svars: { DemoCopy: 'DB$ CopySpellAbility | Defined$ TriggeredSpellAbility | MayChooseTarget$ True | Optional$ True | RememberCopies$ True | SubAbility$ DemoOpp',
      DemoOpp: 'DB$ ChoosePlayer | Defined$ You | Choices$ Player.Opponent | ConditionDefined$ Remembered | ConditionPresent$ Spell | SubAbility$ DemoOppCopy',
      DemoOppCopy: 'DB$ CopySpellAbility | Controller$ ChosenPlayer | Defined$ TriggeredSpellAbility | MayChooseTarget$ True | Optional$ True | ConditionDefined$ Remembered | ConditionPresent$ Spell | SubAbility$ DemoClean',
      DemoClean: 'DB$ Cleanup | ClearRemembered$ True | ClearChosenPlayer$ True' } };
  if (name === 'Casualty') return { t: { Mode: 'SpellCast', ValidCard: 'Card.Self+casualty', Execute: 'CasualtyCopy' }, // 702.153a: "when you do, copy this spell"
    svars: { CasualtyCopy: `DB$ CopySpellAbility | Defined$ TriggeredSpellAbility | MayChooseTarget$ True${/SetLoyalty\$ Casualty/.test(k) ? ' | NonLegendary$ True | SetLoyalty$ Casualty' : ''}` } }; // "the copy isn't legendary and has starting loyalty X"
  if (name === 'Replicate') return { t: { Mode: 'SpellCast', ValidCard: 'Card.Self', CheckSVar: 'ReplicateAmount', Execute: 'ReplicateCopy' }, // 702.56a
    svars: { ReplicateCopy: 'DB$ CopySpellAbility | Defined$ TriggeredSpellAbility | Amount$ ReplicateAmount | MayChooseTarget$ True', ReplicateAmount: 'Count$Replicated' } };
  if (name === 'Fading') return { t: { Mode: 'Phase', Phase: 'Upkeep', ValidPlayer: 'You', TriggerZones: 'Battlefield', Execute: 'FadeSac' }, // 702.32a: remove a fade counter; if you can't, sacrifice it
    svars: { FadeSac: 'DB$ Sacrifice | Defined$ Self | ConditionPresent$ Card.Self+counters_EQ0_FADE | SubAbility$ FadeTick', FadeTick: 'DB$ RemoveCounter | Defined$ Self | CounterType$ FADE | CounterNum$ 1' } };
  if (name === 'Squad') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self', CheckSVar: 'SquadAmount', Execute: 'SquadCopies' }, // 702.157a
    svars: { SquadCopies: 'DB$ CopyPermanent | Defined$ Self | NumCopies$ SquadAmount', SquadAmount: 'Count$Squad' } };
  if (name === 'Storm') return { t: { Mode: 'SpellCast', ValidCard: 'Card.Self', Execute: 'StormCopy' }, // 702.40a
    svars: { StormCopy: 'DB$ CopySpellAbility | Defined$ TriggeredSpellAbility | Amount$ StormCount | MayChooseTarget$ True', StormCount: 'Count$StormCount' } };
  if (name === 'Gravestorm') return { t: { Mode: 'SpellCast', ValidCard: 'Card.Self', Execute: 'GravestormCopy' }, // 702.69a: a copy for each permanent put into a graveyard from the battlefield this turn
    svars: { GravestormCopy: 'DB$ CopySpellAbility | Defined$ TriggeredSpellAbility | Amount$ GravestormCount | MayChooseTarget$ True', GravestormCount: 'Count$ThisTurnEntered_Graveyard_from_Battlefield_Card' } };
  return null;
}

/** Special actions that exile a card from hand to cast it on a later turn (116.2h foretell, 116.2k plot): {kind, cost}. */
export const exileActionOf = keywords => keywords.map(k => k.split(':')).filter(([n]) => n === 'Foretell' || n === 'Plot')
  .map(([n, cost]) => (n === 'Foretell' ? { kind: 'foretell', cost: '2', label: 'vorhersagen' } : { kind: 'plot', cost, label: 'planen' }))[0] || null;

/** 702.62a: "Suspend N—[cost]": [{n, cost}] of a card's keywords. */
export const suspendOf = keywords => keywords.filter(k => /^Suspend:\d+:/.test(k)).map(k => { const [, n, cost] = k.split(':'); return { n: +n, cost }; });

// shortcut: Assist (702.132a) lets another player help pay generic mana; nobody is ever asked, so the caster pays all of it (legal, help is optional). Upgrade for team play
support('kw:Assist', 'kw:Haunt', 'kw:Mutate', 'trig:Mutates', 'trig:Mutates.ValidCard', 'trig:Mutates.Execute', 'trig:Mutates.TriggerZones');
// shortcut: Companion (702.139) works only from outside the game; decks have no sideboard, so in the deck or as commander it is just the creature. Upgrade with a companion slot in the deck import
support('kw:Companion', 'kw:HIDDEN CARDNAME count as Muscle Burst.'); // read by Muscle Burst's hasKeyword count
support('kw:Start your engines');
support('kw:A deck can have any number of cards named CARDNAME.', 'kw:CARDNAME can be your commander.', 'kw:UntapAdjust', 'kw:OnlyUntapChosen'); // deck building only (100.2a, 903.3d): engine/deck.js reads it from the Oracle text
support('kw:Soulbond', 'kw:Demonstrate'); // 702.95: Bond in misc.js, unpairing in sba.js // 702.179a: sba.js (704.5aa), speed up in ops.js loseLife
support('kw:Absorb', 'kw:Surge', 'kw:Rampage', 'kw:Cipher', 'kw:Graft', 'kw:Tribute', 'kw:For Mirrodin', 'kw:Ravenous', 'kw:Sneak', 'kw:Web-slinging', 'kw:Prowl', 'kw:Offering', 'kw:Blitz', 'kw:Mayhem', 'kw:Ninjutsu', 'kw:Bestow', 'kw:Living Weapon', 'kw:Modular', 'kw:Vanishing', 'kw:Disturb', 'kw:Aftermath', 'valid:unblocked', 'kw:Class', 'trig:ClassLevelGained', 'trig:ClassLevelGained.ClassLevel', 'static:Continuous.ClassLevel', 'kw:Partner with', 'kw:Dash', 'kw:Warp', 'kw:Impending', 'kw:AlternateAdditionalCost', 'kw:Entwine', 'kw:Station', 'kw:Level up', 'kw:Soulshift', 'kw:Bloodthirst', 'kw:Improvise', 'kw:Foretell', 'kw:Plot', 'trig:Foretell', 'trig:BecomesPlotted', 'valid:foretold');
support('kw:Devour X', 'kw:Amplify', 'kw:Ascend', 'kw:Spectacle', 'kw:Tiered', 'kw:Bargain', 'cond:Bargain', 'count:Bargain', 'count:Bargained', 'kw:Harmonize', 'kw:Prototype', 'kw:Reconfigure', 'kw:Embalm', 'kw:Saddle', 'kw:Fuse', 'kw:Battle cry', 'kw:Afterlife', 'kw:Afflict', 'kw:Ingest', 'kw:Renown', 'valid:IsRenowned', 'trig:BecomeRenowned', 'trig:BecomeRenowned.ValidCard', 'kw:Dethrone', 'kw:Melee', 'kw:Training', 'kw:Job select', 'kw:Exploit', 'kw:Backup', 'kw:Unleash', 'kw:Devour', 'count:Devoured', 'valid:HasDevoured', 'trig:Exploited', 'trig:Exploited.ValidCard', 'trig:Exploited.ValidSource',
  'kw:Fortify', 'kw:Teamwork', 'count:Teamwork', 'kw:Transfigure', 'kw:Craft', 'kw:Casualty', 'kw:Casualty X', 'valid:casualty', 'kw:Conspire', 'valid:conspired', 'kw:Splice', 'kw:Spree', 'api:*.ModeCost', 'kw:Gift', 'valid:PromisedGift', 'count:PromisedGift', 'defined:Promised', 'api:Draw.GiftDescription', 'api:Token.GiftDescription', 'kw:Fading', 'kw:Sunburst', 'kw:Scavenge', 'kw:Outlast', 'kw:Prevent all damage that would be dealt to CARDNAME.', 'kw:Prevent all combat damage that would be dealt to CARDNAME.', 'kw:Prevent all combat damage that would be dealt to and dealt by CARDNAME.', 'kw:Prevent all damage that would be dealt to and dealt by CARDNAME.', 'kw:Prevent all damage that would be dealt by CARDNAME.', 'kw:Prevent all combat damage that would be dealt by CARDNAME.', 'kw:Compleated', 'kw:Squad', 'kw:Miracle', 'kw:Replicate', 'kw:Strive', 'count:Replicated', 'kw:Umbra armor', 'kw:Transmute', 'kw:Encore', 'kw:Escalate', 'kw:Offspring', 'valid:offspring', 'kw:Myriad', 'kw:Firebending', 'kw:Split second', 'kw:Eternalize', 'kw:Retrace', 'kw:Jump-start', 'kw:Reinforce', 'kw:Freerunning', 'kw:Emerge', 'kw:Read ahead', 'kw:Enlist', 'kw:Champion', 'kw:Awaken', 'count:Emerged', 'count:Emerged.CardToughness', 'count:Emerged.CardPower', 'count:Emerged.CardManaCost', 'kw:Fabricate', 'kw:Mobilize', 'kw:Evolve', 'valid:evolves', 'kw:Multikicker', 'kw:Riot', 'kw:Madness', 'kw:Cumulative upkeep', 'kw:Morph', 'kw:Megamorph', 'kw:Disguise', 'kw:Unearth', 'kw:Escape', 'kw:Buyback', 'kw:Rebound', 'kw:Cascade', 'kw:Crew', 'kw:Equip', 'kw:Enchant', 'kw:Cycling', 'kw:Flashback', 'kw:Overload', 'kw:Evoke', 'kw:Kicker', 'kw:Echo', 'kw:etbCounter', 'kw:Devoid', 'kw:Delve', 'kw:Mentor', 'kw:Suspend',
  'kw:Poisonous', 'kw:Living metal', 'kw:More Than Meets the Eye', 'kw:Beam me up', 'kw:Gravestorm', 'kw:Exalted', 'kw:Extort', 'kw:Increment', 'kw:Provoke', 'kw:Recover', 'kw:Hideaway', 'kw:Bushido', 'kw:Annihilator', 'kw:Decayed', 'kw:Ripple', 'kw:Flanking', 'kw:Persist', 'kw:Undying', 'kw:Storm', 'kw:Toxic',
  'kw:Partner', 'kw:Choose a Background', "kw:Doctor's companion", 'kw:Friends forever', 'kw:TypeCycling', 'kw:Affinity', 'kw:Convoke', // only deck building (903.3c); the deck check knows them
  'valid:kicked', 'valid:evoked', 'cond:Kicked');
