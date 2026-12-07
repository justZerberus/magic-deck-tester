// Keyword abilities that Forge builds from K: lines (702). Their abilities are addressed by the key 'K:<keyword>'
// (paramsOf in ability.js), so stack objects stay plain JSON.
import { support } from './forge/registry.js';

const tail = args => args.slice(1).join(':');

/** Forge params of the ability a keyword stands for, or null. */
export function kwParams(kw) {
  const [name, ...args] = kw.split(':');
  switch (name) {
    case 'Equip': // 702.6a
      return { AB: 'Attach', Cost: args[0], ValidTgts: args[1] || 'Creature.YouCtrl', SorcerySpeed: 'True', Equip: 'True', SpellDescription: `Ausrüsten ${args[0]}` };
    case 'Enchant': // 702.5a, 303.4a
      return { SP: 'Attach', ValidTgts: args[0] || 'Creature', SpellDescription: `Verzaubert: ${tail(args) || args[0]}` };
    case 'Cycling': // 702.29a
      return { AB: 'Draw', Cost: `${args[0]} Discard<1/CARDNAME>`, ActivationZone: 'Hand', Cycling: 'True', SpellDescription: `Umwandeln ${args[0]}` };
    case 'Crew': // 702.122a: tap untapped creatures with total power N: it becomes an artifact creature until end of turn
      return { AB: 'Animate', Cost: `Crew<${args[0]}>`, Defined: 'Self', Types: 'Artifact,Creature', SpellDescription: `Bemannen ${args[0]}` };
    default: return null;
  }
}

/** Keyword abilities that are activated abilities of a card in a zone: [{ab, params}]. */
export const kwActivated = (keywords, zone) => keywords.map(k => ({ ab: `K:${k}`, params: kwParams(k) }))
  .filter(x => x.params?.AB && (x.params.ActivationZone ? x.params.ActivationZone.toLowerCase() === zone : zone === 'battlefield'));

/** Alternative costs from keywords (118.9): [{alt, cost, zone}]. Flashback is cast from the graveyard (702.34a). */
export function kwAltCosts(keywords) {
  const out = [];
  for (const k of keywords) {
    const [name, cost] = k.split(':');
    if (name === 'Flashback') out.push({ alt: 'Flashback', cost, zone: 'graveyard', label: 'Rückblende' });
    if (name === 'Overload') out.push({ alt: 'Overload', cost, zone: 'hand', label: 'Überladen' }); // 702.96a
    if (name === 'Evoke') out.push({ alt: 'Evoke', cost, zone: 'hand', label: 'Herbeirufen' }); // 702.74a
  }
  return out;
}

/** 702.33a kicker: optional additional costs. */
export const kickers = keywords => keywords.filter(k => k.startsWith('Kicker:')).map(k => k.slice(7));

/** Triggered abilities of keywords handled here (Echo 702.30a, Evoke 702.74a). Same shape as keywordTriggers in triggers.js. */
export function kwTriggers(k) {
  const [name, ...args] = k.split(':');
  if (name === 'Evoke') return { t: { Mode: 'ChangesZone', Destination: 'Battlefield', ValidCard: 'Card.Self+evoked', Execute: 'EvokeSac' },
    svars: { EvokeSac: 'DB$ Sacrifice | Defined$ Self' } };
  if (name === 'Mentor') return { t: { Mode: 'Attacks', ValidCard: 'Card.Self', TriggerZones: 'Battlefield', Execute: 'MentorCounter' }, // 702.134a
    svars: { MentorCounter: 'DB$ PutCounter | ValidTgts$ Creature.attacking+powerLTMentorX | CounterType$ P1P1 | CounterNum$ 1', MentorX: 'Count$CardPower' } };
  if (name === 'Echo') return { t: { Mode: 'Phase', Phase: 'Upkeep', ValidPlayer: 'You', TriggerZones: 'Battlefield', IsPresent: 'Card.Self+echoDue', Execute: 'EchoPay' },
    svars: { EchoPay: `DB$ Sacrifice | Defined$ Self | UnlessCost$ ${args[0]} | UnlessPayer$ You | SubAbility$ EchoDone`, EchoDone: 'DB$ EchoPaid' } };
  if (name === 'Suspend') return { t: { Mode: 'Phase', Phase: 'Upkeep', ValidPlayer: 'You', TriggerZones: 'Exile', IsPresent: 'Card.Self+counters_GE1_TIME', PresentZone: 'Exile', Execute: 'SuspendTick' },
    // shortcut: "when the last time counter is removed" is part of the upkeep trigger, not a trigger of its own; nobody can respond in between
    svars: { SuspendTick: 'DB$ RemoveCounter | Defined$ Self | CounterType$ TIME | CounterNum$ 1 | SubAbility$ SuspendCast',
      SuspendCast: 'DB$ Play | Defined$ Self | WithoutManaCost$ True | Optional$ True | Suspended$ True | ConditionPresent$ Card.Self+counters_EQ0_TIME | ConditionZone$ Exile' } };
  return null;
}

/** 702.62a: "Suspend N—[cost]": [{n, cost}] of a card's keywords. */
export const suspendOf = keywords => keywords.filter(k => /^Suspend:\d+:/.test(k)).map(k => { const [, n, cost] = k.split(':'); return { n: +n, cost }; });

support('kw:Crew', 'kw:Equip', 'kw:Enchant', 'kw:Cycling', 'kw:Flashback', 'kw:Overload', 'kw:Evoke', 'kw:Kicker', 'kw:Echo', 'kw:etbCounter', 'kw:Devoid', 'kw:Delve', 'kw:Mentor', 'kw:Suspend',
  'valid:kicked', 'valid:evoked', 'cond:Kicked');
