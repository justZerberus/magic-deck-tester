// Static abilities (604) and the layer system (613): Forge S: lines and continuous effects from resolved abilities.
// ch() in state.js calls applyLayers for objects on the battlefield.
import { layers, ch, thisTurn, is, sick, hasKw, seatInDirection } from './state.js';
import { def, isLandType, creatureTypes } from './db.js';
import { amount, valid, defined, conditionsHold, chosenOf, ZONES, isCasting, castFaceDown } from './forge/eval.js';
import { runtime } from './forge/ability.js';
import { svarParams } from './forge/parse.js';
import { move, obj, hooks as zoneHooks } from './zones.js';
import { playerRef, isPlayerRef, seatOf, protectedFrom } from './ops.js';
import { support } from './forge/registry.js';
import { classStatics } from './keywords.js';
import { parseCost } from './costs.js';
import { inPhases } from './triggers.js';

const CARD_TYPES = ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery'];
const SUPERTYPES = ['Basic', 'Legendary', 'Snow', 'World'];
const BASIC_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
const COLOR = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' };
const words = v => String(v).split(/\s*&\s*|\s*,\s*/).filter(Boolean);

const KEYWORD_COUNTERS = ['Flying', 'First Strike', 'Double Strike', 'Deathtouch', 'Decayed', 'Exalted', 'Haste', 'Hexproof', 'Indestructible', 'Lifelink', 'Menace', 'Reach', 'Shadow', 'Trample', 'Vigilance']; // 122.1b
/** Evaluate the layer parameters of a static or effect into a modification {AddPower: 2, AddKeyword: […] …}. */
/** "has flying as long as a card exiled with it has flying; the same is true for …": the listed keywords some card in that zone has. */
export function sharedKeywords(s, sa, p, list) {
  const zone = (p.SharedKeywordsZone || 'Battlefield').toLowerCase(), ids = zone === 'battlefield' ? s.battlefield : zone === 'exile' ? s.exile : s.players.flatMap(pl => pl[zone] || []);
  const have = ids.filter(id => !p.SharedRestrictions || valid(s, id, p.SharedRestrictions, sa)).map(id => ch(s, s.objs[id]));
  return list.filter(k => have.some(c => hasKw(c, k)));
}
export function modOf(s, sa, p) {
  const m = {};
  for (const k of ['AddPower', 'AddToughness', 'SetPower', 'SetToughness']) if (p[k] != null) m[k] = amount(s, sa, p[k]);
  for (const k of ['AddKeyword', 'RemoveKeyword', 'CantHaveKeyword']) if (p[k]) m[k] = p[k].split(/\s*&\s*/);
  if (p.SharedKeywordsZone && m.AddKeyword) m.AddKeyword = sharedKeywords(s, sa, p, m.AddKeyword); // Cairn Wanderer, Soulflayer
  if (p.CalcKeywordN && m.AddKeyword) m.AddKeyword = m.AddKeyword.map(k => k.replace(/:N\b/, `:${amount(s, sa, p.CalcKeywordN)}`)); // "soulshift X, where X is the number of Spirits you control" (Kodama of the Center Tree)
  if (p.KeywordDefined && m.AddKeyword) { // "protection from each mana value among artifacts you control" (Rebbec): the values now, as Protection:Card.cmcEQn
    const cmcs = [...new Set(s.battlefield.filter(id => valid(s, id, p.KeywordDefined, sa)).map(id => ch(s, s.objs[id]).cmc || 0))].sort((a, b) => a - b);
    m.AddKeyword = m.AddKeyword.map(k => (k === 'Protection from EachCMCAmongDefined' ? `Protection:${cmcs.map(n => `Card.cmcEQ${n}`).join(',') || 'Card.cmcEQ-1'}:Protection from mana value ${cmcs.join(', ')}` : k));
  }
  if (p.AddHiddenKeyword) m.AddKeyword = [...(m.AddKeyword || []), ...p.AddHiddenKeyword.split(/\s*&\s*/).map(k => `HIDDEN ${k}`)]; // rules text without reminder
  if (p.AddType) m.AddType = words(p.AddType).map(w => (w === 'ChosenType' ? chosenOf(s, sa).type : w === 'ChosenType2' ? chosenOf(s, sa).type2 : w)).filter(Boolean); // ChosenType2: the second choice (Illusionary Terrain)
  // 613.1f: granted abilities keep the svars of the card that grants them (their sub-abilities and X live there)
  for (const [k, prefix] of [['AddAbility', ''], ['AddTrigger', 'G:'], ['AddReplacementEffect', 'R:']]) if (p[k]) {
    m[k] = p[k].split(/\s*&\s*/).map(n => ({ key: prefix + n, params: svarParams(sa.svars?.[n] || ''), svars: sa.svars, src: sa.src })).filter(g => g.params);
    for (const g of m[k]) if (g.params.Cost?.includes('OriginalHost')) g.params = { ...g.params, Cost: g.params.Cost.replace(/OriginalHost(?!:)/g, `OriginalHost:${sa.src}`) }; // "Unattach Leonin Bola", "Sacrifice Blazing Torch": which one
  }
  if (p.GainsAbilitiesOf || p.GainsAbilitiesOfDefined) m.AddAbility = [...(m.AddAbility || []), ...gainedAbilities(s, sa, p)];
  if (p.GainsTriggerAbsOf) m.AddTrigger = [...(m.AddTrigger || []), ...gainedTriggers(s, sa, p)];
  if (p.SetName) m.SetName = p.SetName === 'ChosenName' ? chosenOf(s, sa).name : p.SetName; // ChosenName: the name chosen (Psychic Paper) // 'loses all other card types and creature types … named Legitimate Businessperson' (applied with layer 1 in applyMods)
  if (p.RemoveType) m.RemoveType = words(p.RemoveType); // "RemoveType$ Creature": no longer that type (205.1b)
  if (p.CanBlockAmount != null) m.CanBlockAmount = amount(s, sa, p.CanBlockAmount); // "can block an additional creature each combat" (509.1a)
  if (p.CanBlockAny === 'True') m.CanBlockAny = true;
  if (p.LethalDamageByPower === 'True') m.LethalByPower = true;
  for (const k of ['SetColor', 'AddColor']) if (p[k]) m[k] = words(p[k]).flatMap(c => (c === 'All' ? Object.values(COLOR) : c === 'ChosenColor' ? (chosenOf(s, sa).colors || [chosenOf(s, sa).color]).filter(Boolean) : COLOR[c] ? [COLOR[c]] : []));
  for (const k of ['RemoveCardTypes', 'RemoveCreatureTypes', 'RemoveSubTypes', 'RemoveLandTypes', 'RemoveArtifactTypes', 'RemoveEnchantmentTypes', 'RemoveAllAbilities', 'CharacteristicDefining', 'AddAllCreatureTypes'])
    if (p[k] === 'True') m[k] = true;
  if (p.RemoveAbility) m.RemoveAbility = [p.RemoveAbility]; // "loses this ability" (Licids): that activated ability's key
  return m;
}

/**
 * 613.1f "has all activated abilities of …" (GainsAbilitiesOf$ in GainsAbilitiesOfZones$, GainsAbilitiesOfDefined$): the printed activated
 * abilities of those cards, each under its own key with that card's svars. shortcut: printed abilities only, not ones they gained themselves
 */
/** 702.140e: abilities of the components below the top one (their own svars; statics: computeStatics). */
function mergedMod(o) {
  const m = { AddKeyword: [], AddAbility: [], AddTrigger: [], AddReplacementEffect: [] };
  o.merged.slice(1).forEach((x, i) => {
    const f = def(x.def)?.faces[x.face || 0];
    if (!f) return;
    m.AddKeyword.push(...f.keywords);
    f.abilities.forEach((q, j) => { if (!q.AB) return; const key = `Merged${i}A${j}`; m.AddAbility.push({ key, params: q, svars: { ...f.svars, [key]: Object.entries(q).map(([k, v]) => `${k}$ ${v}`).join(' | ') }, src: o.id }); });
    f.triggers.forEach((t, j) => m.AddTrigger.push({ key: `G:Merged${i}T${j}`, params: t, svars: f.svars, src: o.id }));
    f.replacements.forEach((r, j) => m.AddReplacementEffect.push({ key: `R:Merged${i}R${j}`, params: r, svars: f.svars, src: o.id }));
  });
  return m;
}

function gainedFrom(s, sa, p, what) {
  const zones = (p.GainsAbilitiesOfZones || 'Battlefield').split(',').map(z => ZONES[z.trim()]);
  return p.GainsAbilitiesOfDefined && !what ? defined(s, sa, p.GainsAbilitiesOfDefined).filter(r => !isPlayerRef(r))
    : zones.flatMap(z => (z === 'battlefield' || z === 'exile' ? s[z] : s.players.flatMap(pl => pl[z]))).filter(id => id !== sa.src && valid(s, id, what || p.GainsAbilitiesOf, sa));
}
/** "… and triggered abilities of the exiled card" (GainsTriggerAbsOf$: Idris, Koh): printed triggers, with that card's svars. */
const gainedTriggers = (s, sa, p) => gainedFrom(s, sa, p, p.GainsTriggerAbsOf).flatMap(id => {
  const o = obj(s, id), f = o && def(o.def)?.faces[o.face || 0];
  return (f?.triggers || []).map((t, j) => ({ key: `G:Gained${id}T${j}`, params: t, svars: f.svars, src: sa.src }));
});
function gainedAbilities(s, sa, p) {
  const ids = gainedFrom(s, sa, p);
  return ids.flatMap(id => {
    const o = obj(s, id), f = o && def(o.def)?.faces[o.face || 0];
    return (f?.abilities || []).flatMap((q, i) => {
      if (!q.AB) return [];
      const only = p.GainsValidAbilities?.split('.')[1]; // "all loyalty abilities of" (Nicol Bolas, Dragon-God), "activated abilities that aren't mana abilities"
      if (only && !{ Loyalty: !!q.Planeswalker, '!Loyalty': !q.Planeswalker, '!ManaAbility': q.AB !== 'Mana' }[only]) return [];
      const key = `Gained${id}A${i}`;
      const lim = p.GainsAbilitiesLimitPerTurn && { ActivationLimit: String(Math.min(+(q.ActivationLimit ?? Infinity), +p.GainsAbilitiesLimitPerTurn)) }; // "each of those abilities only once each turn" (Mairsil)
      return [{ key, params: lim ? { ...q, ...lim } : q, svars: { ...f.svars, [key]: Object.entries(q).map(([k, v]) => `${k}$ ${v}`).join(' | ') }, src: sa.src }];
    });
  });
}
support(...['GainsAbilitiesOf', 'GainsAbilitiesOfZones', 'GainsAbilitiesOfDefined', 'GainsAbilitiesLimitPerTurn', 'GainsTriggerAbsOf', 'KeywordDefined', 'SharedKeywordsZone', 'SharedRestrictions'].map(k => `static:Continuous.${k}`)); // KeywordDefined: modOf

const ENCHANTMENT_TYPES = ['Aura', 'Background', 'Cartouche', 'Case', 'Class', 'Curse', 'Plan', 'Role', 'Room', 'Rune', 'Saga', 'Shard', 'Shrine']; // 205.3h
const ARTIFACT_TYPES = ['Attraction', 'Blood', 'Bobblehead', 'Book', 'Clue', 'Communicator', 'Contraption', 'Equipment', 'Food', 'Fortification', 'Gold', 'Heartwood', 'Incubator', 'Infinity', 'Junk', 'Lander',
  'Map', 'Mutagen', 'Powerstone', 'Spacecraft', 'Stone', 'Treasure', 'Vehicle', 'Vibranium']; // 205.3g
/** 613.1: apply modifications (each {ts, mod}) layer by layer, in timestamp order within a layer (613.7). */
// shortcut: no dependencies (613.8) and no copy (1) or control (2) layers here, add them with Clone/GainControl statics
export function applyMods(c, mods, counters) {
  mods.sort((a, b) => a.ts - b.ts);
  for (const { mod: m } of mods) { // layer 1 (copy exceptions, 707.9b) and 4: type
    if (m.SetName) c.name = m.SetName;
    if (m.SetLoyalty != null && counters?.LOYALTY == null) c.loyalty = m.SetLoyalty; // "except it has loyalty 1" (Jace, Mirror Mage; 707.9b); on the battlefield its counters count
    if (m.NonLegendary) c.supertypes = c.supertypes.filter(t => t !== 'Legendary');
    if (m.RemoveCost) { c.cost = null; c.cmc = 0; }
    if (m.RemoveCardTypes) c.types = [];
    if (m.RemoveType) for (const k of ['types', 'supertypes', 'subtypes']) c[k] = c[k].filter(t => !m.RemoveType.includes(t));
    if (m.RemoveCreatureTypes || m.RemoveSubTypes) c.subtypes = [];
    if (m.RemoveLandTypes) c.subtypes = c.subtypes.filter(t => !isLandType(t)); // 305.7
    if (m.RemoveArtifactTypes) c.subtypes = c.subtypes.filter(t => !ARTIFACT_TYPES.includes(t)); // Swift Reconfiguration: no longer Equipment
    if (m.RemoveEnchantmentTypes) c.subtypes = c.subtypes.filter(t => !ENCHANTMENT_TYPES.includes(t));
    if (m.AddAllCreatureTypes) c.subtypes = [...new Set([...c.subtypes, ...creatureTypes()])]; // "is every creature type" (as changeling, 702.73a)
    for (const w of m.AddType || []) {
      if (w === 'AllBasicLandType') c.subtypes.push(...BASIC_TYPES.filter(t => !c.subtypes.includes(t)));
      else if (CARD_TYPES.includes(w)) { if (!c.types.includes(w)) c.types.push(w); }
      else if (SUPERTYPES.includes(w)) { if (!c.supertypes.includes(w)) c.supertypes.push(w); }
      else if (!c.subtypes.includes(w)) c.subtypes.push(w);
    }
  }
  for (const { mod: m } of mods) { // layer 5: color
    if (m.SetColor) c.colors = [...m.SetColor];
    for (const x of m.AddColor || []) if (!c.colors.includes(x)) c.colors.push(x);
  }
  for (const { mod: m } of mods) { // layer 6: abilities
    if (m.RemoveAllAbilities) { c.keywords = []; c.noAbilities = true; c.grantedAbilities = []; c.grantedTriggers = []; c.grantedReplacements = []; }
    if (m.RemoveKeyword) c.keywords = c.keywords.filter(k => !m.RemoveKeyword.includes(k));
    if (m.RemoveAbility) c.removedAbilities = [...(c.removedAbilities || []), ...m.RemoveAbility];
    if (m.AddKeyword) c.keywords.push(...m.AddKeyword);
    if (m.AddAbility) c.grantedAbilities = [...(c.grantedAbilities || []), ...m.AddAbility];
    if (m.CanBlockAmount) c.extraBlocks = (c.extraBlocks || 0) + m.CanBlockAmount;
    if (m.CanBlockAny) c.extraBlocks = Infinity;
    if (m.LethalByPower) c.lethalByPower = true; // "lethal damage … is determined by their power" (Zilortha)
    if (m.AddTrigger) c.grantedTriggers = [...(c.grantedTriggers || []), ...m.AddTrigger.map(g => ({ key: g.key, t: g.params, svars: g.svars, host: g.src }))];
    if (m.AddReplacementEffect) c.grantedReplacements = [...(c.grantedReplacements || []), ...m.AddReplacementEffect.map(g => ({ ...g.params, grantSvars: g.svars }))];
  }
  const cant = mods.flatMap(x => x.mod.CantHaveKeyword || []); // "can't have hexproof": also those granted later (Arcane Lighthouse)
  if (cant.length) c.keywords = c.keywords.filter(k => !cant.includes(k.split(':')[0]));
  for (const pass of [true, false]) for (const { mod: m } of mods) { // 7a characteristic-defining, then 7b set
    if (!!m.CharacteristicDefining !== pass) continue;
    if (m.SetPower != null) c.p = m.SetPower;
    if (m.SetToughness != null) c.t = m.SetToughness;
  }
  c.baseP = c.p; c.baseT = c.t; // 208.4b: base power and toughness, after 7a and 7b
  const n = (counters?.P1P1 || 0) - (counters?.M1M1 || 0); // 7c: counters and modifications
  if (c.p != null) c.p += n;
  if (c.t != null) c.t += n;
  for (const { mod: m } of mods) {
    if (m.AddPower && c.p != null) c.p += m.AddPower;
    if (m.AddToughness && c.t != null) c.t += m.AddToughness;
  }
  if (c.p != null && c.t != null && c.keywords.filter(k => k === SWITCH_PT).length % 2) [c.p, c.t] = [c.t, c.p]; // 7d (613.4d): two switches cancel out
  return c;
}
const SWITCH_PT = "HIDDEN CARDNAME's power and toughness are switched";
support(`kw:${SWITCH_PT}`);

// Statics are recomputed on every ch() call outside readOnly(); inside, statics and characteristics are computed once.
// While statics are being evaluated, ch() answers without statics (their conditions and affected sets read the
// unmodified objects). shortcut: wrong only when one static's affected set depends on another static (613.8), rare.
let busy = 0;

/** Static abilities of a mode that apply now: [{src, st, sa}]. Sources: permanents, objects in the command zone. */
// While nothing changes (finding legal actions, checking state-based actions, a view) the active statics and the
// characteristics of each object are computed once.
let frozen = null;
export function readOnly(s, fn) {
  if (frozen) return fn();
  frozen = { s, m: new Map(), ch: new WeakMap(), bare: new WeakMap() }; // bare: without statics, as seen from inside a static's count (Coat of Arms: n² otherwise)
  try { return fn(); } finally { frozen = null; }
}

/** How often a boast or power-up ability may be activated (each turn / at all): 1, or more by an Activations static (Birgi: MinLimit$ 2). */
export const activationLimit = (s, seat, o, kind) => Math.max(1, ...activeStatics(s, 'Activations')
  .filter(({ st, sa }) => (st.ValidSA || '').split(',').includes(`Activated.${kind}`) && (!st.ValidCard || valid(s, o.id, st.ValidCard, sa))
    && (!st.ValidPlayer || valid(s, playerRef(seat), st.ValidPlayer, sa)))
  .map(({ st }) => +st.MinLimit || 0));
support('static:Activations', ...['ValidCard', 'ValidSA', 'ValidPlayer', 'MinLimit'].map(k => `static:Activations.${k}`), 'valid:Boast', 'valid:PowerUp');

/** 500.4: the mana symbols seat doesn't lose as steps and phases end (UnspentMana: Omnath, Electro; no ManaType$: all, Upwelling). */
const MANA_TYPES = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G', Colorless: 'C' };
/** "You may look at an additional two cards each time you surveil" (Enhanced Surveillance). shortcut: Optional$ always taken, looking at more never hurts unless the library is nearly empty */
export const surveilExtra = (s, seat) => activeStatics(s, 'SurveilNum').filter(({ st, sa }) => !st.ValidPlayer || valid(s, playerRef(seat), st.ValidPlayer, sa)).reduce((n, { st, sa }) => n + amount(s, sa, st.Num ?? 1), 0);
support('static:CantBecomeMonarch', 'static:CantBecomeMonarch.ValidPlayer'); // ops.js becomeMonarch
support('static:SurveilNum', 'static:SurveilNum.Num', 'static:SurveilNum.ValidPlayer', 'static:SurveilNum.Optional');
export const keptMana = (s, seat) => new Set(activeStatics(s, 'UnspentMana').filter(({ st, sa }) => !st.ValidPlayer || valid(s, playerRef(seat), st.ValidPlayer, sa))
  .flatMap(({ st }) => (st.ManaType ? st.ManaType.split(',').map(t => MANA_TYPES[t.trim()]) : Object.values(MANA_TYPES))));
support('static:UnspentMana', 'static:UnspentMana.ValidPlayer', 'static:UnspentMana.ManaType');

/** "Damage can't be prevented" (Forge CantPreventDamage): for this damage event {src, target, combat}? (615.12) */
export const cantPrevent = (s, d) => !!d.noPrevent || activeStatics(s, 'CantPreventDamage').some(({ st, sa }) => (!st.IsCombat || (st.IsCombat === 'True') === !!d.combat)
  && (!st.ValidSource || valid(s, d.src, st.ValidSource, sa)) && (!(st.Affected || st.ValidTarget) || valid(s, d.target, st.Affected || st.ValidTarget, sa)));
support(...['', '.ValidSource', '.IsCombat', '.Affected', '.ValidTarget'].map(p => `static:CantPreventDamage${p}`));

export function activeStatics(s, mode) {
  if (frozen?.s === s) {
    if (!frozen.m.has(mode)) frozen.m.set(mode, computeStatics(s, mode));
    return frozen.m.get(mode);
  }
  return computeStatics(s, mode);
}

function computeStatics(s, mode) {
  busy++;
  try {
    const out = [], granted = new Map(); // Animate staticAbilities$: "becomes a creature with 'during your turn, it has first strike'" (Restless Spire)
    for (const e of s.effects) if (e.addStatic) for (const id of e.ids || []) granted.set(id, [...(granted.get(id) || []), ...e.addStatic]);
    const stripped = new Set(s.effects.filter(e => e.mod?.RemoveAllAbilities).flatMap(e => e.ids || [])); // 613.1f: "loses all abilities" by an effect; shortcut: statics granted by effects stay, whatever their timestamp // shortcut: the svars it reads come from the object itself, enough for the cards that animate themselves
    for (const id of [...s.battlefield, ...s.command]) {
      const o = s.objs[id], f = def(o.def)?.faces[o.face || 0];
      for (const st of o.statics || (f ? [...(stripped.has(id) ? [] : [...f.statics, ...classStatics(f), ...(o.copyMod?.AddStatic || []).map(x => svarParams(x)).filter(Boolean)]), ...(granted.get(id) || []).map(x => svarParams(x)).filter(Boolean)] : [])) { // effect objects (Forge "Effect") carry their own statics
        if (st.Mode !== mode && !st.Mode?.split(',').includes(mode)) continue; // "CantAttack,CantBlock"
        const zone = st.EffectZone || 'Battlefield';
        if (!o.effect && (o.zone === 'command' ? !['Command', 'All'].includes(zone) : !['Battlefield', 'All'].includes(zone))) continue;
        const sa = runtime(s, { src: id, ctrl: o.ctrl ?? o.owner, def: o.def, face: o.face, ability: true, // ForgetCounter$: "for as long as it has a vow counter on it"
          remembered: o.forgetCounter ? o.remembered?.filter(r => s.objs[r]?.counters?.[o.forgetCounter] > 0) : o.remembered });
        try { if (conditionsHold(s, sa, st)) out.push({ src: o, st, sa }); } catch { /* unsupported condition: inactive */ }
      }
      if (mode === 'Continuous' && o.counters?.HONE > 0 && o.attachedTo != null) // 122.1j: "a hone counter on an Equipment gives +1/+0 to any creature that Equipment is attached to"
        out.push({ src: o, st: { Mode: 'Continuous', Affected: 'Creature.AttachedBy', AddPower: String(o.counters.HONE) }, sa: runtime(s, { src: id, ctrl: o.ctrl, def: o.def, face: o.face, ability: true }) });
      if (o.merged && !stripped.has(id)) for (const x of o.merged.slice(1)) for (const st of def(x.def)?.faces[x.face || 0]?.statics || []) { // 702.140e: statics of the lower components, with their svars
        if (st.Mode !== mode && !st.Mode?.split(',').includes(mode)) continue;
        if (!['Battlefield', 'All'].includes(st.EffectZone || 'Battlefield')) continue;
        const sa = runtime(s, { src: id, ctrl: o.ctrl, def: x.def, face: x.face, ability: true, remembered: o.remembered });
        try { if (conditionsHold(s, sa, st)) out.push({ src: o, st, sa }); } catch { /* unsupported condition: inactive */ }
      }
    }
    // 613.1f: statics granted by Continuous statics (AddStaticAbility$), with the svars of the granting card; not granted further
    for (const g of (mode === 'Continuous' ? [...out] : activeStatics(s, 'Continuous')).filter(x => x.st.AddStaticAbility && !x.granted)) {
      try {
        for (const id of affectedBy(s, g)) for (const name of g.st.AddStaticAbility.split(/\s*[&,]\s*/)) {
          const st = svarParams(g.sa.svars?.[name] || ''), o = s.objs[id];
          if (!st || (st.Mode !== mode && !st.Mode?.split(',').includes(mode))) continue;
          const sa = runtime(s, { src: id, ctrl: o.ctrl, def: o.def, face: o.face, ability: true, extraSvars: g.sa.svars });
          try { if (conditionsHold(s, sa, st)) out.push({ src: o, st, sa, granted: true }); } catch { /* unsupported condition: inactive */ }
        }
      } catch { /* unsupported Affected: grants nothing */ }
    }
    const lost = new Set(out.filter(x => x.st.RemoveAllAbilities === 'True').flatMap(x => affectedBy(s, x))); // 613.1f
    return lost.size ? out.filter(x => !lost.has(x.src.id)) : out;
  } finally { busy--; }
}

/** 509.1b: "can't be blocked by more than one creature", "… except by three or more", "… unless all creatures defending player controls block it" (MinMaxBlocker): {min, max} for attacker a; min null: all. */
export const EXACTLY_ONE = 'CARDNAME must be blocked by exactly one creature if able.'; // 509.1b and 509.1c: at most one, and one if able
export function blockerLimits(s, a) {
  let min = 1, max = Infinity;
  for (const { st, sa } of activeStatics(s, 'MinMaxBlocker')) {
    try { if (st.ValidCard && !valid(s, a, st.ValidCard, sa)) continue; } catch { continue; }
    if (st.Min === 'All') min = null;
    else if (st.Min && min != null) min = Math.max(min, amount(s, sa, st.Min));
    if (st.Max) max = Math.min(max, amount(s, sa, st.Max));
  }
  if (s.objs[a] && hasKw(ch(s, s.objs[a]), EXACTLY_ONE)) max = Math.min(max, 1); // Nacatl War-Pride
  return { min, max };
}
support('static:MinMaxBlocker', ...['ValidCard', 'Min', 'Max'].map(p => `static:MinMaxBlocker.${p}`));

/** 702.3b: "can attack as though it didn't have defender" (CanAttackDefender); with a target: may it attack that one ("players who attacked you", ValidAttacked). */
export const attacksDespiteDefender = (s, id, target) => activeStatics(s, 'CanAttackDefender').some(({ st, sa }) => {
  try { return (!st.ValidCard || valid(s, id, st.ValidCard, sa)) && (target == null || !st.ValidAttacked || valid(s, target, st.ValidAttacked, sa)); } catch { return false; }
});
support('static:CanAttackDefender', 'static:CanAttackDefender.ValidCard', 'static:CanAttackDefender.ValidAttacked');

/** 510.1a: the combat damage a creature assigns: its power, or its toughness ("assigns combat damage equal to its toughness", CombatDamageToughness). */
export function combatPower(s, id) {
  const c = ch(s, s.objs[id]);
  if (activeStatics(s, 'AssignNoCombatDamage').some(({ st, sa }) => { try { return !st.ValidCard || valid(s, id, st.ValidCard, sa); } catch { return false; } })) return 0; // "assigns no combat damage this turn" (Carrion Rats)
  return activeStatics(s, 'CombatDamageToughness').some(({ st, sa }) => { try { return !st.ValidCard || valid(s, id, st.ValidCard, sa); } catch { return false; } }) ? c.t : c.p;
}
support('static:CombatDamageToughness', 'static:CombatDamageToughness.ValidCard', 'static:AssignNoCombatDamage', 'static:AssignNoCombatDamage.ValidCard');

/** Does a Continuous static affect object id? AffectedZone$ (default Battlefield; All = every zone): "spells you cast have cascade" (Abaddon), "creature cards you own that aren't on the battlefield" (Leyline of Transformation). */
function affects(s, { st, sa }, id) { // id: an object id, or an object that isn't in the state (a card as the spell it would be)
  const zone = obj(s, id)?.zone;
  if (st.ExcludeZone?.split(',').some(z => z.toLowerCase() === zone)) return false;
  if (st.AffectedDefined ? !defined(s, sa, st.AffectedDefined).includes(obj(s, id)?.id) : !st.Affected || !(st.AffectedZone || 'Battlefield').split(',').some(z => z === 'All' || z.toLowerCase() === zone)) return false;
  return !st.Affected || valid(s, id, st.Affected, sa);
}
const affectedBy = (s, x) => s.battlefield.filter(id => affects(s, x, id));

/** Layer modifications that apply to o: statics, then resolved effects (s.effects). */
layers.apply = (s, o, c) => {
  const memo = frozen?.s === s ? (busy ? frozen.bare : frozen.ch) : null;
  if (memo?.has(o)) return memo.get(o);
  const mods = [];
  if (!busy) {
    let own = [];
    if (o.zone !== 'battlefield' && o.zone !== 'command' && s.objs[o.id] === o) { busy++; try { own = ownStatics(s, o.id, 'Continuous'); } finally { busy--; } } // its own statics from its zone ("if this is in a graveyard …": Diligent Farmhand, the Surveyors' max speed)
    for (const x of [...activeStatics(s, 'Continuous'), ...own]) {
      if (o.zone !== 'battlefield' && !x.st.AffectedZone) continue; // cheap: most statics only reach the battlefield
      busy++;
      // AffectedX: an amount counted from the affected object ("+2/+0 for each Equipment attached to it")
      // x lives as long as its readOnly scope (or this call): without AffectedX the mod is the same for every object it affects
      try { if (affects(s, x, s.objs[o.id] === o ? o.id : o)) mods.push({ ts: x.src.ts, mod: Object.values(x.st).includes('AffectedX') ? modOf(s, { ...x.sa, src: o.id }, x.st) : (x.mod ??= modOf(s, x.sa, x.st)) }); } catch { /* unsupported part: skipped */ } finally { busy--; }
    }
    // 604.3: a characteristic-defining ability (no Affected$) defines the object itself, in every zone (Tarmogoyf, Cruel Somnophage)
    // ExcludeZone$: "as long as Grist isn't on the battlefield, it's a 1/1 Insect creature" (in the library, the graveyard, the command zone, on the stack)
    for (const st of def(o.def)?.faces[o.face || 0]?.statics || []) if (st.Mode === 'Continuous' && st.CharacteristicDefining === 'True' && !st.AffectedDefined
      && (!st.Affected || st.Affected === 'Card.Self' && st.ExcludeZone && !st.ExcludeZone.split(',').some(z => z.toLowerCase() === o.zone))) {
      busy++;
      try { mods.push({ ts: o.ts ?? 0, mod: modOf(s, runtime(s, { src: o.id, ctrl: o.ctrl ?? o.owner, def: o.def, face: o.face, ability: true, remembered: o.remembered }), st) }); } catch { /* unsupported amount: printed values */ } finally { busy--; } // "slime counters on Gutter Grime": the token's Remembered
    }
  }
  for (const e of s.effects) if (e.ids.includes(o.id)) mods.push(e);
  const kwc = KEYWORD_COUNTERS.filter(k => o.counters?.[k] > 0);
  // shortcut: keyword counters get the object's timestamp, not each counter's own (613.7); upgrade if "loses flying" vs a later flying counter matters
  if (kwc.length) mods.push({ ts: o.ts ?? 0, mod: { AddKeyword: kwc } }); // 122.1b: a keyword counter gives the object that keyword
  if (o.impending && o.counters?.TIME > 0) mods.push({ ts: o.ts ?? 0, mod: { RemoveType: ['Creature'] } }); // 702.176a: not a creature while it has a time counter
  if (o.copyMod) mods.push({ ts: -1, mod: o.copyMod }); // 707.9b: part of the copiable values, so before every other effect of its layer
  if (o.merged?.length > 1) mods.push({ ts: -1, mod: mergedMod(o) }); // 702.140e: a mutated permanent has the abilities of every component (copiable, 731.2a)
  if (o.attachedTo != null && typeof o.attachedTo === 'number' && c.keywords.some(k => k.startsWith('Reconfigure:'))) mods.push({ ts: Infinity, mod: { RemoveType: ['Creature'] } }); // 702.151b
  const r = applyMods(c, mods, o.counters);
  memo?.set(o, r);
  return r;
};

/** Continuous statics that affect a player (Affected$ You / Player / Opponent). */
export function playerStatics(s, seat) {
  return activeStatics(s, 'Continuous').filter(x => x.st.Affected && valid(s, `p${seat}`, x.st.Affected, x.sa) && !ignores(s, seat, x));
}
/** 116.2d: the player paid to ignore this static ability's effect this turn (Leonin Arbiter); game.js ignoreEffect */
export const ignores = (s, seat, x) => !!x.st.IgnoreEffectCost && (s.ignoring || []).some(i => i.seat === seat && i.src === x.src.id && i.turn === s.turn.n);
support('static:Continuous.IgnoreEffectCost', 'static:PlotZone', 'static:PlotZone.ValidCard');

/** Power a creature counts with when it crews, saddles or stations: "as though its power were 2 greater", "using its toughness" (Forge TapPowerValue, CardLists.getTotalPower). */
export const tapPower = (s, id, kind) => {
  const o = obj(s, id), c = o.lki ? o : ch(s, o);
  let mod = 0, tough = false;
  for (const { st, sa } of activeStatics(s, 'TapPowerValue')) {
    if (!(st.ValidSA || '').split(',').some(v => v.split('+')[0] === `Activated.${kind}`) || !valid(s, id, st.ValidCard || 'Card.Self', sa)) continue;
    if (st.Value === 'Toughness') tough = true; else mod += amount(s, sa, st.Value);
  }
  return Math.max(0, tough ? c.t ?? 0 : (c.p ?? 0) + mod);
};
support('static:TapPowerValue', 'static:TapPowerValue.ValidSA', 'static:TapPowerValue.ValidCard', 'static:TapPowerValue.Value', 'valid:Crew', 'valid:Saddle', 'valid:Station',
  'static:CantAttach', 'static:CantAttach.ValidCard', 'static:CantTransform', 'static:CantTransform.ValidCard', 'static:CantAttach.Target', 'static:IgnorePlaneswalkerZeroLoyaltyRule', 'static:IgnorePlaneswalkerZeroLoyaltyRule.ValidCard'); // ops.js cantAttach, sba.js 704.5i // ValidSA is read by tapPower only // PlotZone: game.js exileActionFor // shortcut: Continuous on players only (Leonin Arbiter); upgrade for Damping Engine, Lost in Thought
/** Keywords a player has (702.11d hexproof, 702.16 protection, "you may pay 2 life rather than {B}"): from statics and from effects (Pump Defined$ You). */
export const playerKeywords = (s, seat) => [...playerStatics(s, seat).flatMap(x => x.st.AddKeyword?.split(/\s*&\s*/) || []),
  ...s.effects.filter(e => e.players?.includes(seat)).flatMap(e => e.mod.AddKeyword || [])];
/** 702.16b, e: is the player protected from this source (its characteristics sc, its controller)? */
export function playerProtected(s, seat, sc, srcCtrl) {
  for (const k of playerKeywords(s, seat)) {
    if (/^Protection from everything$/i.test(k)) return true;
    const m = k.match(/^Protection:Player\.(Opponent|You)\b/); // "protection from each of your opponents"
    if (m && srcCtrl != null && (m[1] === 'Opponent' ? srcCtrl !== seat : srcCtrl === seat)) return true;
    if (!m && protectedFrom(s, { keywords: [k] }, { ...sc, ctrl: srcCtrl })) return true;
  }
  return false;
}
zoneHooks.playerProtected = (s, seat, src) => { const o = obj(s, src); return !!o && playerProtected(s, seat, o.lki ? o : ch(s, o), o.ctrl); };

/** 305.2: lands a player may play this turn. */
export const landLimit = (s, seat) => 1 + playerStatics(s, seat).reduce((n, x) => n + (+x.st.AdjustLandPlays || 0), 0);
/** 402.2: maximum hand size (Infinity for "no maximum hand size"). */
export function maxHandSize(s, seat) {
  const st = playerStatics(s, seat), set = st.filter(x => x.st.SetMaxHandSize != null);
  if (set.some(x => x.st.SetMaxHandSize === 'Unlimited')) return Infinity;
  let n = set.length ? amount(s, set.at(-1).sa, set.at(-1).st.SetMaxHandSize) : 7; // shortcut: of several "is N", the last one found wins (no timestamps, 613.7)
  for (const x of st) if (x.st.RaiseMaxHandSize) n += amount(s, x.sa, x.st.RaiseMaxHandSize);
  return Math.max(0, n);
}

support('static:Continuous.CanBlockAmount', 'static:Continuous.CanBlockAny', 'static:Continuous.LethalDamageByPower');
support('static:Continuous', ...['Affected', 'AffectedDefined', 'AffectedZone', 'ExcludeZone', 'GainsValidAbilities', 'ManaConversion', 'EffectZone', 'AddPower', 'AddToughness', 'SetPower', 'SetToughness',
  'AddKeyword', 'CalcKeywordN', 'RemoveKeyword', 'CantHaveKeyword', 'AddType', 'SetColor', 'AddColor', 'RemoveCardTypes', 'RemoveCreatureTypes', 'RemoveSubTypes', 'RemoveLandTypes', 'RemoveArtifactTypes',
  'RemoveAllAbilities', 'CharacteristicDefining', 'SetName', 'AddHiddenKeyword', 'AdjustLandPlays', 'SetMaxHandSize', 'RaiseMaxHandSize', 'AddAllCreatureTypes', 'AddSVar', 'AddAbility', 'AddTrigger', 'AddReplacementEffect', 'AddStaticAbility', 'RemoveType', 'Goad'].map(p => `static:Continuous.${p}`),
  'static:*.EffectZone');

// --- statics outside the layer system ----------------------------------------------------------------------------
/** A card's own statics of a mode that work from any zone (EffectZone$ All), e.g. "this spell costs {1} less". */
function ownStatics(s, id, mode) {
  const o = s.objs[id], cast = isCasting(id), inActive = o && (o.zone === 'battlefield' || o.zone === 'command'); // those are in activeStatics
  if (!o || (inActive && !cast)) return [];
  const f = def(o.def)?.faces[o.face || 0], at = z => (!inActive && (z === 'All' || z.toLowerCase() === o.zone)) || (cast && z === 'Stack'); // EffectZone$ Stack: while this spell is cast (Liesa)
  return (f?.statics || []).filter(st => st.Mode === mode && (st.EffectZone || '').split(',').some(at))
    .map(st => ({ src: o, st, sa: runtime(s, { src: id, ctrl: o.ctrl ?? o.owner, def: o.def, face: o.face, ability: true }) }))
    .filter(x => { try { return conditionsHold(s, x.sa, x.st); } catch { return false; } });
}
/**
 * Hidden cards seat may look at (Continuous MayLookAt$ You: the static's controller, Player: everyone, i.e. revealed):
 * the top of libraries, hands ("play with your hand revealed"), face-down exiled cards.
 * shortcut: only the top card of each library is checked (every such card says TopLibrary), extend for "top X"
 */
export function mayLookAt(s, seat) {
  const tops = s.players.map(p => p.library[0]).filter(id => id != null);
  const zone = { Library: tops, Hand: s.players.flatMap(p => p.hand), Exile: s.exile };
  const out = new Set();
  for (const { st, sa } of [...activeStatics(s, 'Continuous'), ...tops.flatMap(id => ownStatics(s, id, 'Continuous'))]) {
    if (!st.MayLookAt || (st.MayLookAt !== 'Player' && sa.ctrl !== seat)) continue;
    for (const id of zone[st.AffectedZone] || []) { try { if (!st.Affected || valid(s, id, st.Affected, sa)) out.add(id); } catch { /* unsupported: hidden */ } }
  }
  return out;
}
support('static:Continuous.MayLookAt', 'static:*.Station', 'static:Continuous.DeclaresBlockers', 'static:Continuous.DeclaresAttackers'); // 722.2a: conditionsHold; Declares…: combat.js

const statics = (s, mode, id) => [...activeStatics(s, mode), ...(id != null ? ownStatics(s, id, mode) : [])];
const who = (s, seat, sa, v) => !v || valid(s, playerRef(seat), v, sa);

/**
 * 601.2f: generic mana a spell (card id) or an activated ability (source id, its params) costs less (negative: more).
 * targets: the chosen targets, or null before they are chosen (reductions that depend on them are assumed to apply).
 */
const MANA_WORD = { White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G', C: 'C' };
/**
 * 609.4b ManaConvert: "you may spend mana as though it were mana of any color" rewrites the cost: colored symbols become generic
 * ("X->AnyColor": a hybrid with X; "nonX<-C": other mana only as colorless, so colored symbols need X; "AnyType->AnyType": {C} too).
 * ctx: what is paid for ({spell} or {src}, as payCtx). shortcut: plain colored and {C} symbols only, hybrid and Phyrexian ones stay
 */
export function convertMana(s, seat, ctx, mana) {
  const what = ctx?.spell ?? ctx?.src, kind = ctx?.spell != null ? 'Spell' : 'Activated';
  const conv = zoneConversions(s, seat, what, kind).flatMap(c => c.split(' '))
    // "… has all activated abilities of … You may spend mana as though it were mana of any color to activate those abilities" (Drana and Linvala)
    .concat(obj(s, what)?.manaConversion?.split(' ') || []) // a Play effect's conversion, on the spell (misc.js convWhile)
    .concat(kind === 'Activated' ? activeStatics(s, 'Continuous').filter(x => x.st.ManaConversion && x.st.GainsAbilitiesOf && x.src.id === what).flatMap(x => x.st.ManaConversion.split(' ')) : []); // shortcut: all its activated abilities, not only the gained ones; fine while such a card has none of its own
  if (!conv.length) return mana;
  const from = conv.map(c => c.match(/^(\w+)->(AnyColor|AnyType)$/)).filter(Boolean), only = conv.map(c => c.match(/^non(\w+)<-C$/)?.[1]).find(Boolean);
  const any = from.some(m => m[1] === 'AnyType'), anyType = from.some(m => m[1] === 'AnyType' && m[2] === 'AnyType'), extra = from.map(m => MANA_WORD[m[1]]).filter(Boolean);
  return mana.map(c => (c === 'C' ? (anyType ? '1' : c) : !'WUBRG'.includes(c) || c.length !== 1 ? c : only ? MANA_WORD[only] ?? c : any ? '1' : extra.length ? [c, ...extra.filter(x => x !== c)].join('/') : c));
}
support('kw:Undaunted');
/** ManaConvert statics for paying for what (a card or spell id; kind Spell or Activated): their ManaConversion strings. AffectedZone$: the card is in that zone
 * ("cast that card … from exile", Abstruse Appropriation); cast() keeps them on the spell. shortcut: ValidSA's ".MayPlaySource" isn't checked (any way of casting it) */
export const zoneConversions = (s, seat, what, kind, zoned = false) => activeStatics(s, 'ManaConvert').filter(({ st, sa }) => (!zoned || st.AffectedZone) && (!st.ValidPlayer || valid(s, playerRef(seat), st.ValidPlayer, sa))
  && (!st.ValidCard || (what != null && valid(s, what, st.ValidCard, sa))) && (!st.ValidSA || st.ValidSA.split(',').some(v => v.split('.')[0] === kind))
  && (!st.AffectedZone || st.AffectedZone.toLowerCase() === obj(s, what)?.zone)).map(x => x.st.ManaConversion);
support('static:ManaConvert', ...['ValidPlayer', 'ValidCard', 'ValidSA', 'ManaConversion', 'AffectedZone'].map(p => `static:ManaConvert.${p}`));

export function costReduction(s, seat, id, { spell, params = {}, targets = null }) {
  let n = 0;
  if (spell) for (const k of ch(s, s.objs[id]).keywords.filter(x => x.startsWith('Affinity:'))) // 702.41a
    n += s.battlefield.filter(x => s.objs[x].ctrl === seat && valid(s, x, k.slice(9).split(':')[0], { ctrl: seat, src: id, svars: {} })).length;
  if (spell && ch(s, s.objs[id]).keywords.includes('Undaunted')) n += s.players.filter(p => p.seat !== seat && !p.lost).length; // 702.125a: {1} less for each opponent
  for (const [mode, sign] of [['ReduceCost', 1], ['RaiseCost', -1]]) for (const { st, sa } of statics(s, mode, spell ? id : null))
    if (!st.Cost && !(st.Color && mode === 'ReduceCost') && costApplies(s, seat, id, st, sa, spell, params, targets)) {
      let r = amount(s, st.Relative === 'True' ? { ...sa, ctrl: seat } : st.Amount === 'AffectedX' ? { ...sa, affected: id } : sa, st.Amount ?? 1); // AffectedX: counted from the spell (Cemetery Prowler) // Relative$: "for each other spell that player has cast" (Damping Sphere)
      if (st.MinMana && sign > 0) { // "can't reduce the mana in that cost to less than one mana" (Training Grounds)
        const total = parseCost(params.Cost || '').filter(x => x.kind === 'mana').flatMap(x => x.syms).reduce((a, x) => a + (/^\d+$/.test(x) ? +x : 1), 0);
        r = Math.min(r, Math.max(0, total - n - +st.MinMana));
      }
      n += sign * (sign < 0 ? Math.max(0, r) : r); // a cost isn't raised by a negative amount (Fireball with no target known yet)
    }
  return n;
}

/**
 * 601.2f: a Relative$ reduction reads the spell itself ("{2} less for each card exiled this way", "if it targets …"), known once its X, targets and
 * optional costs are chosen; costReduction counted it with none of them, this is the rest.
 * Whether the spell can be cast at all is judged with bestRelativeReduction (one target), else without it.
 * shortcut: Gorex (X, several targets) needs its full cost in mana to be offered, estimate the best case when a card needs it.
 */
export function relativeReduction(s, seat, id, targets) {
  const o = s.objs[id], keep = { x: o.x, optionalPaid: o.optionalPaid }, zero = Object.fromEntries(Object.keys(o.announced || {}).map(k => [k, '0'])); // the base counts announced values as 0 (601.2b)
  const at = (sa, st, tg) => amount(s, { ...sa, ctrl: seat, targetsFor: () => tg }, st.Amount ?? 1);
  let n = 0;
  for (const [mode, sign] of [['ReduceCost', 1], ['RaiseCost', -1]]) for (const { st, sa } of statics(s, mode, id)) if (st.Relative === 'True' && !st.Cost && !st.Color && costApplies(s, seat, id, st, sa, true, {}, targets)) {
    try {
      const pos = v => (sign < 0 ? Math.max(0, v) : v), full = pos(at(sa, st, targets)); // RaiseCost: "{1} more for each target beyond the first" (Fireball)
      Object.assign(o, { x: 0, optionalPaid: undefined });
      n += sign * (full - pos(at({ ...sa, svars: { ...sa.svars, ...zero } }, st, [])));
    } catch { /* unsupported amount: no change */ } finally { Object.assign(o, keep); }
  }
  for (const { st, sa } of statics(s, 'RaiseCost', id)) if (st.UnlessValidTarget === 'True' && costApplies(s, seat, id, st, sa, true, {}, targets)) try { n -= amount(s, { ...sa, ctrl: seat }, st.Amount ?? 1); } catch { /* no change */ } // Mavinda: decided by the chosen targets
  return n;
}

/** For offering a spell: the largest relative reduction a single one of these targets would give ("if it targets …", Not of This World). */
export function bestRelativeReduction(s, seat, id, options) {
  if (!statics(s, 'ReduceCost', id).some(({ st }) => st.Relative === 'True')) return 0;
  return Math.max(0, ...options().map(t => relativeReduction(s, seat, id, [t])));
}

/**
 * 601.2f: mana symbols a spell costs less ("{W}{U}{B}{R}{G} less", ReduceCost Color$, Amount$ times): [{c, spill}]; spill: a color the
 * cost lacks reduces generic mana instead (not with IgnoreGeneric$: "reduces only the amount of colored mana you pay").
 * shortcut: reductions that depend on the targets (ValidTarget$) are assumed to apply, add a target check when a card needs it.
 */
export function colorReduction(s, seat, id) {
  const out = [];
  for (const { st, sa } of statics(s, 'ReduceCost', id)) if (st.Color && costApplies(s, seat, id, st, sa, true, {}, null))
    for (let i = amount(s, sa, st.Amount ?? 1); i > 0; i--) for (const c of st.Color.split(/\s+/)) out.push({ c, spill: st.IgnoreGeneric !== 'True' });
  return out;
}
/** "each spell that would cost less than three mana to cast costs three mana to cast" (Trinisphere, SetCost RaiseTo$): the least total mana, or 0. */
export const costFloor = (s, seat, id) => Math.max(0, ...statics(s, 'SetCost', id).filter(({ st, sa }) => st.RaiseTo === 'True' && costApplies(s, seat, id, st, sa, true, {}, null)).map(({ sa, st }) => amount(s, sa, st.Amount ?? 0)));
support('static:SetCost', ...['ValidCard', 'Type', 'Amount', 'RaiseTo'].map(p => `static:SetCost.${p}`));
support('valid:isTurnFaceUp', 'valid:Unlock', 'valid:MorphUp', 'valid:ManifestUp', 'valid:Plotting', 'valid:Foretelling', 'static:ForetellAnyTurn', 'static:ForetellAnyTurn.ValidPlayer', 'valid:isCastFaceDown', 'static:RaiseCost.Amount', 'static:ReduceCost.Color', 'static:ReduceCost.IgnoreGeneric', 'valid:Static', 'valid:Plotting', 'valid:Unlock'); // ValidSpell$ Static.Plotting: read in costApplies, never by valid()

/** 601.2f: additional costs other than generic mana from RaiseCost statics (Cost$ PayLife<3>, Cost$ B …), as cost strings; only once targets are known. */
/** "PayLife<X>" with X a count the game knows (Liesa: Count$CommanderCastFromCommandZone), not a value announced while casting. */
const counted = (sa, cost) => { const v = cost.match(/<([A-Za-z]\w*)[/>]/)?.[1]; return !!v && /^Count\$(?!xPaid)/.test(sa.svars?.[v] || ''); };
export const extraCosts = (s, seat, id, { spell, params = {}, targets }) =>
  statics(s, 'RaiseCost', spell ? id : null).filter(({ st, sa }) => st.Cost && costApplies(s, seat, id, st, sa, spell, params, targets))
    .map(({ st, sa }) => {
      const c = s.objs[id]?.announced || counted(sa, st.Cost) ? st.Cost.replace(/<([A-Za-z]\w*)([/>])/g, (m, v, e) => `<${amount(s, sa, v)}${e}`) : st.Cost; // "ExileFromHand<Y/Card.White>": Y as announced (March of Otherworldly Light)
      return st.Amount ? Array(amount(s, sa, st.Amount)).fill(c).join(' ') : c; // Amount$: "pay {1}{G} any number of times" (Announce$, 601.2b)
    }).filter(c => c && !/<0[/>]/.test(c));

function costApplies(s, seat, id, st, sa, spell, params, targets) {
  const forSpells = st.ValidSpell ? /^Spell/.test(st.ValidSpell) : !st.Type || st.Type === 'Spell', vs = st.Type === 'Foretell' ? 'Static.Foretelling' : st.ValidSpell; // Type$ Foretell: the foretell special action (Ranar)
  if (spell !== forSpells) return false;
  if (vs === 'Spell.isCastFaceDown' && !s.objs[id]?.hidden && !castFaceDown(id)) return false; // "face-down creature spells you cast" (Dream Chisel)
  else if (spell && vs && vs !== 'Spell' && vs !== 'Spell.isCastFaceDown' && !vs.split(',').some(v => v === 'Spell' || (/^Spell\./.test(v) && valid(s, id, v.replace(/^Spell/, 'Card'), sa)))) return false; // "flashback costs" (Catalyst Stone); was ignored before
  // shortcut: the cost is totaled before optional additional costs are chosen, so "if it's bargained" / "the first kicked spell" (Hamlet Glutton, Vine Gecko) never reduce; upgrade by totaling after the kicker loop in cast()
  if ((params.Static || vs?.startsWith('Static.')) && vs !== `Static.${params.Static}`) return false; // special actions: "plotting cards costs {2} less", "unlock costs"
  if (!spell && vs && !(['Activated', 'Activated.!ManaAbility'].includes(vs) || vs === `Static.${params.Static}` || (vs === 'Activated.Equip' && params.Equip) || (vs === 'Activated.Loyalty' && params.Planeswalker))) return false;
  try {
    if (!who(s, seat, sa, st.Activator)) return false;
    if (st.ValidCard && !valid(s, id, st.ValidCard, sa)) return false;
    if (st.Affected && !valid(s, id, st.Affected, sa)) return false;
    if (st.Phases && !inPhases(s.turn.step, st.Phases)) return false; // "during your end step" (Closing Statement) // "this spell costs {3} more" (Hurkyl's Final Meditation: Affected$ Card.Self)
    if (st.FirstForetell === 'True' && s.players[seat].foretoldTurn === s.turn.n) return false; // "the first card you foretell each turn"
    if (st.OnlyFirstSpell === 'True' && (thisTurn(s).cast || []).some(c => c !== id && obj(s, c)?.ctrl === seat && (!st.ValidCard || valid(s, c, st.ValidCard, sa)))) return false; // "the first creature spell you cast each turn"
    if (st.AffectedZone && s.objs[id]?.zone !== st.AffectedZone.toLowerCase()) return false; // "activated abilities of creatures you control" (on the battlefield)
    if (st.UnlessValidTarget === 'True') { if (!targets || targets.some(t => valid(s, t, st.ValidTarget, sa))) return false; } // "if that spell doesn't target a creature you control, it costs {8} more" (Mavinda): only once its targets are known
    else if (st.ValidTarget && (targets || st.Cost) && !(targets || []).some(t => valid(s, t, st.ValidTarget, sa))) return false; // extra costs need a matching target
    if (st.Cost && /X|Y/.test(st.Cost) && !s.objs[id]?.announced && !counted(sa, st.Cost)) return false; // shortcut: variable extra costs (PayLife<X>, Discard<X/…>) are skipped unless announced (601.2b), add them with cards that need them
    return true;
  } catch { return false; } // unsupported part: no change
}
support('static:CantRegenerate', 'static:CantRegenerate.ValidCard'); // checked in ops.js destroy
support('static:RaiseCost.Affected', 'api:*.RaiseCost', 'static:RaiseCost.UnlessValidTarget', 'static:ReduceCost.FirstForetell', 'static:ReduceCost.Type', 'static:ReduceCost.Relative', 'static:ReduceCost.OnlyFirstSpell', 'static:RaiseCost.Cost', 'static:RaiseCost.Relative', 'static:ReduceCost.MinMana', 'static:ReduceCost.AffectedZone', 'static:RaiseCost.AffectedZone');

/** 601.3e, 702.8: "you may cast … as though it had flash". */
const flashStatics = (s, seat, id) => statics(s, 'CastWithFlash', id).filter(({ st, sa }) => who(s, seat, sa, st.Caster) && (!st.ValidCard || valid(s, id, st.ValidCard, sa))
  && (!st.AffectedZone || st.AffectedZone.split(',').some(z => z.trim().toLowerCase() === s.objs[id]?.zone)) // Winding Canyons: from these zones
  && (!st.Phases || inPhases(s.turn.step, st.Phases))); // "during each opponent's end step" (Final-Word Phantom)
export const castWithFlash = (s, seat, id) => flashStatics(s, seat, id).length > 0;
/** "as though it had flash if X is 3 or less" (Silver Scrutiny): when every flash permission asks that of the spell, the ValidSA (and its static) the spell on the stack has to fit (601.2e). */
export const flashOnlyIf = (s, seat, id) => { const xs = flashStatics(s, seat, id); return xs.length && xs.every(x => /XCost|Teamwork/.test(x.st.ValidSA || '')) ? xs[0] : null; };

/** Alternative costs a card grants itself (Forge AlternativeCost with ValidSA$ Spell.Self / ValidCard$ Card.Self): [{alt, cost, st}]. */
export function ownAltCosts(face) {
  return face.statics.map((st, i) => ({ st, alt: `S${i}`, cost: st.Cost }))
    .filter(({ st }) => st.Mode === 'AlternativeCost' && /^Spell/.test(st.ValidSA || '') && (/Self/.test(st.ValidSA) || st.ValidCard === 'Card.Self'));
}
/** Can seat use the alternative cost of static st on card id now (its conditions, ValidPlayer)? */
export function altCostUsable(s, seat, id, st) {
  const o = s.objs[id], sa = runtime(s, { src: id, ctrl: seat, def: o.def, face: o.face, ability: true });
  try { return (!st.ValidPlayer || st.ValidPlayer === 'You') && conditionsHold(s, sa, st); } catch { return false; }
}

/** 601.3b: may seat play card id from the zone it is in (Forge Continuous MayPlay$, e.g. "you may cast CARDNAME from your graveyard")? */
/** 601.3b: the static that lets seat play card id from where it is ({st, sa}), or null. MayPlayLimit$ N: N times each turn. */
// MayPlayDontGrantZonePermissions$ (dontGrant): only changes the cost of a spell castable from its zone anyway ("you may pay {0} rather than …")
export function playPermission(s, seat, id, active = activeStatics(s, 'Continuous'), dontGrant = false) {
  const zone = s.objs[id]?.zone, used = thisTurn(s).mayPlayed || {};
  const who = x => { const m = x.st.MayPlayPlayer; return !m ? x.sa.ctrl === seat : m === 'CardOwner' ? s.objs[id].owner === seat : m === 'Exiler' ? s.objs[id].exiler === seat : m === 'Player' ? true : /^(ActivePlayer|Player\.Active)$/.test(m) ? s.turn.active === seat : valid(s, playerRef(seat), m, x.sa); }; // who may play it (Aluren: any player; Exiler: who exiled it with Dig, Shared Fate)
  return [...active, ...ownStatics(s, id, 'Continuous')].find(x => x.st.MayPlay === 'True' && who(x) && (x.st.MayPlayDontGrantZonePermissions === 'True') === dontGrant
    && (x.st.AffectedZone || '').split(',').some(z => z.toLowerCase() === zone) && valid(s, id, x.st.Affected, x.sa)
    && !(x.st.MayPlayLimit && (used[permKey(x)] || 0) >= +x.st.MayPlayLimit)) || null;
}
export const mayPlay = (s, seat, id, active) => !!playPermission(s, seat, id, active);
const permKey = x => `${x.src.id}:${x.st.Description ?? x.st.Affected}`;
/** A card was played with this permission (counts toward MayPlayLimit). */
export const usePermission = (s, x) => { if (x?.st.MayPlayLimit) { const u = (thisTurn(s).mayPlayed ||= {}); u[permKey(x)] = (u[permKey(x)] || 0) + 1; } };
/**
 * The mana part of a spell cast with a permission: none (MayPlayWithoutManaCost, 118.9), or payable with mana of any
 * type/color (MayPlayIgnoreType/IgnoreColor). shortcut: "any type/color" turns colored symbols into generic ones, so a
 * hybrid or Phyrexian symbol costs {1}; exact for the usual "spend mana as though it were mana of any type"
 */
export function permittedCost(parts, x, cmc = 0, tax = 0) {
  if (!x) return parts;
  const extra = [...(x.st.RaiseCost ? parseCost(x.st.RaiseCost) : []), ...(tax ? [{ kind: 'mana', syms: [String(tax)] }] : [])]; // 601.2f: "… by sacrificing a land in addition"; 903.8 the commander tax stays
  if (x.st.MayPlayWithoutManaCost === 'True') return [...parts.filter(p => p.kind !== 'mana'), ...extra];
  // 118.9: "pay life equal to its mana value rather than pay its mana cost"; shortcut: reductions of the mana cost are lost, apply them after
  if (x.st.MayPlayAltManaCost) return [...parts.filter(p => p.kind !== 'mana'), ...parseCost(x.st.MayPlayAltManaCost.replace(/ConvertedManaCost/g, String(cmc))), ...extra];
  if (x.st.MayPlayIgnoreType === 'True' || x.st.MayPlayIgnoreColor === 'True') return [...parts.map(p => (p.kind === 'mana' ? { ...p, syms: p.syms.map(y => (/^(\d+|X)$/.test(y) ? y : '1')) } : p)), ...extra];
  return [...parts, ...extra];
}
support(...['ReplaceGraveyard', 'MayPlayLimit', 'MayPlayDontGrantZonePermissions', 'RaiseCost', 'MayPlayWithoutManaCost', 'MayPlayIgnoreType', 'MayPlayIgnoreColor', 'MayPlayText', 'MayPlayAltManaCost', 'ValidAfterStack', 'MayPlaySnowIgnoreColor'].map(k => `static:Continuous.${k}`)); // ValidAfterStack: game.js castSpell; MayPlaySnowIgnoreColor (Draugr Necromancer): shortcut: the pool doesn't know snow sources, so the colors must match, upgrade with snow mana in the pool
/** 118.9: alternative costs for equip abilities (Forge AlternativeCost ValidSA$ Activated.Equip), as cost strings. */
export const equipAltCosts = (s, seat) => activeStatics(s, 'AlternativeCost')
  .filter(({ st, sa }) => st.ValidSA === 'Activated.Equip' && (!st.ValidPlayer || st.ValidPlayer === 'You') && sa.ctrl === seat).map(x => x.st.Cost);
export const mayPlayStatics = s => activeStatics(s, 'Continuous').filter(x => x.st.MayPlay === 'True');

// 509.1b restrictions and 508.1d requirements
export const cantBlock = (s, id) => activeStatics(s, 'CantBlock').some(({ st, sa }) => valid(s, id, st.ValidCard, sa));
export const cantBeBlockedBy = (s, a, b) => activeStatics(s, 'CantBlockBy').some(({ st, sa }) => (!st.ValidAttacker || valid(s, a, st.ValidAttacker, sa)) && (!st.ValidBlocker || valid(s, b, st.ValidBlocker, sa)) && (!st.ValidDefender || valid(s, playerRef(s.objs[b].ctrl), st.ValidDefender, sa))); // ValidDefender: the blocking player
/** 508.1c: "can't attack (you / unless defending player controls an Island)" for attacker id and what it would attack. */
export const cantAttack = (s, id, target) => activeStatics(s, 'CantAttack').some(({ st, sa }) => {
  try {
    if (st.ValidCard && !valid(s, id, st.ValidCard, sa)) return false;
    if (st.Target && !valid(s, target, st.Target, sa)) return false;
    if (st.DefenderNotNearestToYouInChosenDirection === 'True') { // Pramikon: only the nearest opponent in the chosen direction (and their planeswalkers)
      const dir = obj(s, sa.src)?.chosen?.direction, c = s.objs[id].ctrl, d = isPlayerRef(target) ? seatOf(target) : s.objs[target].protector ?? s.objs[target].ctrl;
      return !!dir && d !== seatInDirection(s, c, dir);
    }
    return !(st.UnlessDefender && defenderHas(s, isPlayerRef(target) ? seatOf(target) : s.objs[target].protector ?? s.objs[target].ctrl, st.UnlessDefender, sa));
  } catch { return false; } // unsupported part: no restriction
});
/** 508.1g: costs to attack with creature id at target ("can't attack you unless its controller pays {2}"): [{cost, sa}], amounts resolved. */
export const attackTaxes = (s, id, target) => activeStatics(s, 'CantAttackUnless').filter(({ st, sa }) => {
  try { return (!st.ValidCard || valid(s, id, st.ValidCard, sa)) && (!st.Target || valid(s, target, st.Target, sa)); } catch { return false; } // unsupported part: no cost
}).map(x => tax(s)(x.st.RememberingAttacker === 'True' ? { ...x, sa: { ...x.sa, remembered: [id] } } : x)); // "X is the number of counters on it" (Nils)
const tax = s => ({ st, sa }) => ({ cost: /^[A-Z]\w*$/.test(st.Cost) && sa.svars?.[st.Cost] ? String(amount(s, sa, st.Cost)) : st.Cost, sa });
/** 509.1d: costs to block with creature id ("creatures can't block unless their controller pays {1} for each"). */
export const blockTaxes = (s, id, attackers = []) => activeStatics(s, 'CantBlockUnless').filter(({ st, sa }) => {
  try { return (!st.ValidCard || valid(s, id, st.ValidCard, sa)) && (!st.Attacker || attackers.some(a => valid(s, a, st.Attacker, sa))); } catch { return false; } // unsupported part: no cost; Attacker$: "can't be blocked unless … for each creature blocking it"
}).map(tax(s));
support('static:CantAttackUnless', ...['ValidCard', 'Target', 'Cost', 'RememberingAttacker'].map(p => `static:CantAttackUnless.${p}`), 'static:CantBlockUnless', ...['ValidCard', 'Cost', 'Attacker'].map(p => `static:CantBlockUnless.${p}`));

/** "Untap … during each other player's untap step" (Seedborn Muse): non-active players' permanents that untap in this untap step (502.3). */
/** 302.6: a creature can't use {T}/{Q} abilities unless it was under its controller's control since their latest turn began (or has haste,
 * or a static lets its abilities be activated "as though it had haste"). */
export const tapSick = (s, o) => is(ch(s, o), 'Creature') && sick(s, o) && !hasKw(ch(s, o), 'Haste')
  && !activeStatics(s, 'ActivateAbilityAsIfHaste').some(({ st, sa }) => !st.ValidCard || valid(s, o.id, st.ValidCard, sa));
// Continuous Duration$: only in Cosima's Effect static, where the Effect's own Duration$ decides
support('static:Continuous.Duration', 'static:CanAttackIfHaste', 'static:CanAttackIfHaste.ValidCard', 'static:CanAttackIfHaste.ValidTarget', 'static:WitherDamage'); // combat.js canAttack; ops.js dealOne
support('static:ActivateAbilityAsIfHaste', 'static:ActivateAbilityAsIfHaste.ValidCard');

export const untapsInOtherStep = s => readOnly(s, () => new Set(activeStatics(s, 'UntapOtherPlayer').filter(({ st, sa }) => sa.ctrl !== s.turn.active && (!st.ValidPlayer || valid(s, playerRef(s.turn.active), st.ValidPlayer, sa)))
  .flatMap(({ st, sa }) => s.battlefield.filter(id => s.objs[id].ctrl === sa.ctrl && valid(s, id, st.ValidCard, sa)))));
support('static:UntapOtherPlayer', 'static:UntapOtherPlayer.ValidCard', 'static:UntapOtherPlayer.ValidPlayer');

/** Forge player property "controls<Valid>" (with "!" for "doesn't control"). */
function defenderHas(s, seat, prop, sa) {
  const m = prop.match(/^(!?)controls(.+)$/);
  if (!m) throw new Error(`UnlessDefender$ ${prop} nicht unterstützt`);
  return !!m[1] !== s.battlefield.some(id => s.objs[id].ctrl === seat && valid(s, id, m[2], sa));
}
/** 101.2: "… can't cast …" (Forge CantBeCast): Caster, the spell, the zone it is cast from, a limit per turn. */
/** 305.2a "can't play lands" (Aggressive Mining), also limited to some lands or zones ("lands from graveyards"). */
export const cantPlayLand = (s, seat, id) => activeStatics(s, 'CantPlayLand').some(({ st, sa }) => {
  try { return who(s, seat, sa, st.Player) && (!st.ValidCard || valid(s, id, st.ValidCard, sa)) && (!st.Origin || st.Origin.split(',').some(z => z.toLowerCase() === s.objs[id].zone)); } catch { return false; }
});
support('static:CantPlayLand', ...['Player', 'ValidCard', 'Origin'].map(p => `static:CantPlayLand.${p}`));
/** "Players can't get counters", "creatures you control can't have -1/-1 counters put on them" (Solemnity, Darksteel Angel). AffectedZone$ Battlefield: ValidCard$ says it too. */
export const cantPutCounter = (s, ref, kind) => activeStatics(s, 'CantPutCounter').some(({ st, sa }) => (!st.CounterType || st.CounterType.split(',').includes(kind))
  && (isPlayerRef(ref) ? !!st.ValidPlayer && valid(s, ref, st.ValidPlayer, sa) : !!st.ValidCard && valid(s, ref, st.ValidCard, sa)));
support('static:BlockTapped', 'static:BlockTapped.ValidCard'); // combat.js canBlock
support('static:CountersRemain', 'static:CountersRemain.ValidCard', 'static:CountersRemain.EffectZone'); // zones.js move()
support('static:DrawFromBottom', 'static:DrawFromBottom.ValidPlayer'); // ops.js draw()
support('static:CantPutCounter', ...['ValidPlayer', 'ValidCard', 'CounterType', 'AffectedZone'].map(p => `static:CantPutCounter.${p}`));
/** "Damage isn't removed from this creature during cleanup steps" (Ancient Adamantoise, 514.2). */
export const keepsDamage = (s, id) => statics(s, 'NoCleanupDamage', id).some(({ st, sa }) => valid(s, id, st.ValidCard, sa));
support('static:NoCleanupDamage', 'static:NoCleanupDamage.ValidCard');
export const cantBeCast = (s, seat, id) => statics(s, 'CantBeCast', id).some(({ st, sa }) => {
  try {
    if (!who(s, seat, sa, st.Caster) || (st.ValidCard && !valid(s, id, st.ValidCard, sa))) return false;
    if (st.Origin && !st.Origin.split(',').some(z => z.toLowerCase() === s.objs[id].zone)) return false;
    if (st.Phases && !inPhases(s.turn.step, st.Phases)) return false; // "during combat" (Marisi)
    if (st.cmcGT === 'Land' && !(ch(s, s.objs[id]).cmc > s.battlefield.filter(x => s.objs[x].ctrl === seat && is(ch(s, s.objs[x]), 'Land')).length)) return false; // "mana value greater than the number of lands that player controls" (Lavinia)
    if (st.OnlySorcerySpeed === 'True') return !(s.turn.active === seat && ['main1', 'main2'].includes(s.turn.step) && !s.stack.length); // "only any time they could cast a sorcery" (307.1)
    return !st.NumLimitEachTurn || (thisTurn(s).cast || []).filter(c => obj(s, c)?.ctrl === seat).length >= +st.NumLimitEachTurn;
  } catch { return false; }
});
/** "Enchanted creature can't crew Vehicles" (Bound in Gold). */
export const cantCrew = (s, id) => activeStatics(s, 'CantCrew').some(({ st, sa }) => { try { return !st.ValidCard || valid(s, id, st.ValidCard, sa); } catch { return false; } });
support('static:CantCrew', 'static:CantCrew.ValidCard', ...['CantAttack', 'CantBlock', 'CantCrew'].map(m => `static:${m}.ValidSA`)); // ValidSA$: for CantBeActivated in the same static (Faith's Fetters)
/** 602.5: "activated abilities of … can't be activated" (CantBeActivated); p: the ability's params. */
export const cantActivate = (s, seat, id, p) => activeStatics(s, 'CantBeActivated').some(({ st, sa }) => {
  if (st.ValidCard && !valid(s, id, st.ValidCard, sa)) return false;
  if (st.Activator && !valid(s, playerRef(seat), st.Activator, sa)) return false;
  if (st.AffectedZone && obj(s, id)?.zone !== st.AffectedZone.toLowerCase()) return false;
  if (st.Phases && !inPhases(s.turn.step, st.Phases)) return false; // "during combat" (Yuriko, Hand to Hand)
  const mana = p.AB === 'Mana' || p.AB === 'ManaReflected' || p.Mana != null;
  const is = pr => {
    if (pr.startsWith('!')) return !is(pr.slice(1));
    if (pr === 'ManaAbility') return mana;
    if (pr === 'Loyalty') return !!p.Planeswalker;
    if (pr === 'Cycling') return !!p.Cycling; // "players can't cycle cards" (Stabilizer); keywords.js marks cycling abilities
    throw new Error(`CantBeActivated ValidSA ${pr} nicht unterstützt`); // shortcut: such a static blocks nothing it can't name
  };
  return !st.ValidSA || st.ValidSA.split(',').some(v => v.split('.').slice(1).flatMap(x => x.split('+')).every(is)); // "Activated.!ManaAbility+!Loyalty"
});
export const goadedBy = (s, id) => [...s.effects.filter(e => e.goad != null && e.ids.includes(id)).map(e => e.goad),
  ...activeStatics(s, 'Continuous').filter(x => x.st.Goad === 'True' && affectedBy(s, x).includes(id)).map(x => x.sa.ctrl)]; // "is goaded" as long as the static applies
/** MustAttack$ of "must attack" statics that apply to id: per static, the refs it must attack if able (Kardur: a player other than you). */
export const mustAttackRefs = (s, id) => activeStatics(s, 'MustAttack').filter(({ st, sa }) => st.MustAttack && valid(s, id, st.ValidCreature, sa))
  .map(({ st, sa }) => (/^(Player|Opponent)\b/.test(st.MustAttack) ? s.players.filter(p => !p.lost).map(p => playerRef(p.seat)).filter(r => valid(s, r, st.MustAttack, sa)) : defined(s, sa, st.MustAttack)).map(String));
export const mustAttack = (s, id) => goadedBy(s, id).length > 0 || s.objs[id]?.attacksIfAble != null || activeStatics(s, 'MustAttack').some(({ st, sa }) => valid(s, id, st.ValidCreature, sa)); // 701.15b

support('static:CantAttack', ...['ValidCard', 'Target', 'UnlessDefender', 'DefenderNotNearestToYouInChosenDirection'].map(p => `static:CantAttack.${p}`), 'static:CantBeCast', ...['ValidCard', 'Caster', 'Origin', 'Phases', 'cmcGT', 'NumLimitEachTurn', 'OnlySorcerySpeed'].map(p => `static:CantBeCast.${p}`),
  'static:RaiseCost', ...['ValidCard', 'Type', 'Amount', 'Activator', 'ValidTarget', 'ValidSpell'].map(p => `static:RaiseCost.${p}`));
support('static:ReduceCost', ...['ValidCard', 'Type', 'Amount', 'Activator', 'ValidTarget', 'ValidSpell'].map(p => `static:ReduceCost.${p}`),
  'static:Continuous.MayPlay', 'static:Continuous.MayPlayWithFlash', 'static:Continuous.ValidSA', 'static:Continuous.MayPlayPlayer', 'static:Continuous.EffectZone', 'static:CastWithFlash', 'static:CastWithFlash.AffectedZone', 'static:CastWithFlash.Phases', 'static:ManaBurn', ...['ValidCard', 'ValidSA', 'Caster'].map(p => `static:CastWithFlash.${p}`),
  'static:AlternativeCost', ...['ValidSA', 'ValidCard', 'ValidPlayer', 'Cost', 'Announce'].map(p => `static:AlternativeCost.${p}`),
  'static:CantBlock', 'static:CantBlock.ValidCard', 'static:CantBlockBy', 'static:CantBlockBy.ValidAttacker', 'static:CantBlockBy.ValidBlocker',
  'static:MustAttack', 'static:MustAttack.ValidCreature', 'static:MustAttack.MustAttack', 'static:CantBeActivated', ...['ValidCard', 'ValidSA', 'Activator', 'AffectedZone', 'Phases'].map(k => `static:CantBeActivated.${k}`));

// --- layer 2: control (613.1b) -----------------------------------------------------------------------------------
/**
 * Static "you control enchanted creature" (Control Magic). Resolved control effects set o.ctrl (and o.ctrlTs); a
 * static with a later timestamp wins over them (613.7), o.baseCtrl keeps the controller the statics override.
 * shortcut: applied with the state-based actions (checkState), not in the middle of a resolution; enough for auras and lords
 */
export function controlLayer(s) {
  if (!s.battlefield.some(id => s.objs[id].baseCtrl != null) && !mayGainControl(s)) return false; // cheap: no static could change control, skip computing them all
  const sts = activeStatics(s, 'Continuous').filter(x => x.st.GainControl);
  if (!sts.length && !s.battlefield.some(id => s.objs[id].baseCtrl != null)) return false;
  let any = false;
  for (const id of s.battlefield) {
    const o = s.objs[id];
    const win = sts.filter(x => x.src.ts > (o.ctrlTs ?? -1) && affects(s, x, id)).sort((a, b) => b.src.ts - a.src.ts)[0];
    const to = win ? newController(s, win) : o.baseCtrl ?? o.ctrl;
    if (to != null && o.baseCtrl == null && to !== o.ctrl) o.baseCtrl = o.ctrl;
    if (!win) delete o.baseCtrl;
    if (to != null && to !== o.ctrl) { s.events.push({ type: 'ChangesController', card: id, from: o.ctrl, to }); o.ctrl = to; o.since = s.turn.n; any = true; } // 302.6: a new controller
  }
  return any;
}
/** Could any static now give control (the sources computeStatics reads; granted or copied statics count as "maybe")? */
const mayGainControl = s => s.effects.some(e => e.addStatic) || [...s.battlefield, ...s.command].some(id => {
  const o = s.objs[id], f = def(o.def)?.faces[o.face || 0];
  return o.statics || o.copyMod?.AddStatic || o.merged || (f && [...f.statics, ...classStatics(f)].some(st => st.GainControl));
});
function newController(s, { st, sa }) {
  try {
    if (st.GainControl === 'You') return sa.ctrl;
    if (st.GainControl === 'ChosenPlayer') return chosenOf(s, sa).player != null ? seatOf(chosenOf(s, sa).player) : null;
    return s.players.find(p => !p.lost && valid(s, playerRef(p.seat), st.GainControl, sa))?.seat ?? null; // "Player.isMonarch"
  } catch { return null; }
}
support('static:Continuous.GainControl');

// --- duration of continuous effects (611.2) ----------------------------------------------------------------------
function undoControl(s, { control: c }) {
  const o = s.objs[c.id];
  if (o?.zone !== 'battlefield') return;
  delete o.ctrlTs; // the effect ends: older statics apply again (controlLayer)
  if (o.baseCtrl != null) o.baseCtrl = c.prev;
  else if (o.ctrl === c.to) { s.events.push({ type: 'ChangesController', card: o.id, from: o.ctrl, to: c.prev }); o.ctrl = c.prev; o.since = s.turn.n; }
}
const removeEffect = (s, id) => { s.command.splice(s.command.indexOf(id), 1); delete s.objs[id]; };

/** "The next spell you cast this turn …" (Forge ForgetOnCast$): such effects end once a matching spell was cast (its costs are paid by then). */
export function forgetOnCast(s, spell) {
  for (const id of [...s.command]) { const e = s.objs[id]; if (e.forgetOnCast && valid(s, spell, e.forgetOnCast, { ctrl: e.ctrl, src: id, svars: {} })) removeEffect(s, id); }
}

/** 514.2 "until end of turn" ('eot'), 511.3 "until end of combat" ('combat'): these effects end now. */
export function endEffects(s, when) {
  const ends = e => e.until === when && e.skip !== s.turn.n;
  for (const e of s.effects) if (ends(e)) endOne(s, e);
  s.effects = s.effects.filter(e => !ends(e));
  for (const id of [...s.command]) if (s.objs[id].effect && ends(s.objs[id])) removeEffect(s, id);
}
function endOne(s, e) {
  if (e.back) for (const { id, from } of e.back.cards) if (s.objs[id]?.zone === 'exile') { // 610.3: back to its previous zone, under its owner's control (610.3c)
    const n = move(s, id, from), r = e.back.ret; // ReturnAbility$: "when an exiled card enters under your control this way" (Lagrella)
    if (n?.zone === 'battlefield' && r && valid(s, n.id, (r.valid || 'Card').replace(/IsTriggerRemembered\+?/, ''), { ctrl: r.ctrl, src: r.src, svars: {} }))
      s.pending.push({ src: r.src, ctrl: r.ctrl, def: r.def, face: r.face || 0, key: 'delayed', exec: r.exec, svars: null, data: { Card: [n.id], CardLKICopy: [n.id] } });
  }
  if (e.control) undoControl(s, e);
  if (e.box) e.box.ids.forEach((id, i) => { if (s.objs[id]?.def.includes('#box:')) s.objs[id].def = e.box.prev[i]; }); // 612.5: the exchange ends
  if (e.text && s.objs[e.text.id]) s.objs[e.text.id].def = s.objs[e.text.id].def.replace(e.text.seg, ''); // 612: the text change ends
  if (e.clone && s.objs[e.clone.id]) { // "becomes a copy until end of turn"
    const o = s.objs[e.clone.id];
    if (o.hidden) { o.hidden = { def: e.clone.prev.def, face: e.clone.prev.face }; o.copyMod = e.clone.prev.copyMod; } // turned face down meanwhile: it stays face down, its real card is the original again (Vesuvan Shapeshifter)
    else Object.assign(o, e.clone.prev);
  }
}
/** lasting() in ability.js: the effect depends on an object that left the battlefield, changed controller or untapped. */
function dependencyGone(s, e) {
  if (e.dependsOn == null) return false;
  const o = s.objs[e.dependsOn];
  return o?.zone !== 'battlefield' || (e.dependsCtrl != null && o.ctrl !== e.dependsCtrl) || (e.whileTapped && !o.tapped) || (e.whileFaceUp && !!o.hidden) || (e.whileAttachedTo !== undefined && o.attachedTo !== e.whileAttachedTo);
}

/** Effects that end because an object left the battlefield (their host, the controlled or remembered object). */
export function expireEffects(s) {
  const gone = id => s.objs[id]?.zone !== 'battlefield';
  s.effects = s.effects.filter(e => {
    if (dependencyGone(s, e)) { endOne(s, e); return false; }
    if (e.back) return true;
    if (e.clone) return !gone(e.clone.id);
    if (!e.control) return true;
    if (gone(e.control.id)) return false;
    if (e.endIf?.includes('LeavesPlay') && gone(e.control.src)) { undoControl(s, e); return false; }
    return true;
  });
  for (const id of [...s.command]) {
    const o = s.objs[id];
    if (o.effect && (dependencyGone(s, o) || (o.exileOnMoved && o.exileOnMoved.some(r => !isPlayerRef(r) && !(o.exileOnMovedFrom || ['battlefield']).includes(s.objs[r]?.zone))))) removeEffect(s, id); // ExileOnMoved$ Stack, Exile …; a remembered player doesn't move (Martyrdom)
  }
}
support(...['StaticAbilities', 'Duration', 'ExileOnMoved'].map(p => `api:Effect.${p}`));

/** 119.7: "your life total can't change" (CantChangeLife), "can't gain life", "can't lose life". dir: 'gain' | 'lose'. */
zoneHooks.lifeLocked = (s, seat, dir) => readOnly(s, () => ['CantChangeLife', dir === 'gain' ? 'CantGainLife' : 'CantLoseLife'].some(m => activeStatics(s, m).some(({ st, sa }) => {
  try { return !st.ValidPlayer || valid(s, playerRef(seat), st.ValidPlayer, sa); } catch { return false; }
})));
support(...['CantChangeLife', 'CantGainLife', 'CantLoseLife', 'Devotion', 'GainLifeRadiation', 'InfectDamage'].flatMap(m => [`static:${m}`, `static:${m}.ValidPlayer`]), 'static:InfectDamage.ValidTarget');
/** "Players can't pay life … to cast spells or activate abilities" (Angel of Jubilation): PayLife costs (game.js payable).
 * shortcut: Phyrexian symbols may still be paid with life (mana.js plan), and ValidCause$ is read as both spells and activated abilities */
zoneHooks.cantPayLife = (s, seat) => readOnly(s, () => activeStatics(s, 'CantPayLife').some(({ st, sa }) => !st.ValidPlayer || valid(s, playerRef(seat), st.ValidPlayer, sa)));
support('static:CantPayLife', ...['ValidPlayer', 'ValidCause', 'ForCost'].map(p => `static:CantPayLife.${p}`));
/** "can't be sacrificed" (Alexios): not chosen, not sacrificed (701.21). */
// ValidCause$ with ForCost$ False: only the spell or ability that is resolving; shortcut: a cost paid while it resolves counts as caused by it
const causedBy = (s, st, sa) => !st.ValidCause || (s.cause != null && !!s.objs[s.cause] && valid(s, s.cause, st.ValidCause, sa));
zoneHooks.cantSacrifice = (s, id) => readOnly(s, () => activeStatics(s, 'CantSacrifice').some(({ st, sa }) => valid(s, id, st.ValidCard || 'Card.Self', sa) && causedBy(s, st, sa)));
/** "spells and abilities your opponents control can't cause you to discard cards" (Tamiyo, Collector of Tales); costs aren't effects (ForCost$ False). */
zoneHooks.cantDiscard = (s, seat) => readOnly(s, () => activeStatics(s, 'CantDiscard').some(({ st, sa }) => (!st.ValidPlayer || valid(s, playerRef(seat), st.ValidPlayer, sa)) && causedBy(s, st, sa)));
support('static:CantDiscard', 'static:CantDiscard.ValidPlayer', 'static:CantDiscard.ValidCause', 'static:CantDiscard.ForCost');
/** "It can't phase in for as long as you control …" (The Phasing of Zhalfir; 702.26). */
zoneHooks.cantPhaseIn = (s, id) => readOnly(s, () => activeStatics(s, 'CantPhaseIn').some(({ st, sa }) => valid(s, id, st.ValidCard || 'Card.Self', sa)));
support('static:CantPhaseIn', 'static:CantPhaseIn.ValidCard');
zoneHooks.cantExile = (s, id) => readOnly(s, () => activeStatics(s, 'CantExile').some(({ st, sa }) => valid(s, id, st.ValidCard || 'Card.Self', sa) && causedBy(s, st, sa)));
support(...['CantSacrifice', 'CantExile'].flatMap(m => ['ValidCause', 'ForCost'].map(p => `static:${m}.${p}`)), 'static:CantExile', 'static:CantExile.ValidCard', 'static:CantExile.Secondary');
support('static:CantSacrifice', 'static:CantSacrifice.ValidCard', 'static:CantSacrifice.ActiveZones', 'static:Continuous.Phases', 'static:IgnoreLegendRule', 'static:IgnoreLegendRule.ValidCard'); // IgnoreLegendRule: read by the legend rule in sba.js
/** "… can't draw cards" / "… can't draw more than one card each turn" (Forge CantDraw, DrawLimit$): the draw doesn't happen (121.3). */
zoneHooks.cantDraw = (s, seat) => readOnly(s, () => activeStatics(s, 'CantDraw').some(({ st, sa }) => {
  try { return (!st.ValidPlayer || valid(s, playerRef(seat), st.ValidPlayer, sa)) && (st.DrawLimit == null || (s.players[seat].drawn || 0) >= +st.DrawLimit); } catch { return false; }
}));
support('static:CantDraw', 'static:CantDraw.ValidPlayer', 'static:CantDraw.DrawLimit');
