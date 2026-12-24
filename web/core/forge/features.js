// Everything a Forge script needs from the engine, as feature strings ("api:Draw", "api:Draw.NumCards",
// "valid:YouCtrl", "count:Valid", "cost:Sac", "kw:Flying" …). A card runs fully automatically when the registry
// supports every feature of it; a top-level ability runs when its own features are supported.
import { parseScript, params, svarParams } from './parse.js';
import { supported } from './registry.js';
import { kwParams, kickers } from '../keywords.js';

// Parameters that only feed texts, prompts or Forge's AI: they never change what happens.
const IGNORE = /^(?:AddSVar|AddSVars|SpellDescription|TriggerDescription|StackDescription|Description|TgtPrompt|IsCurse|Secondary|Image|SacMessage|ListTitle|Separator|ShowChoice|ChoiceTitle|AITgts|AILogic|AIPreference|Activation|PumpZone|sVars)$|Desc(?:ription)?$|Prompt$|Title$|Message$|^AI/;
const VALID = /^Valid(?!Mode$|Zone$|CounterType$|AttackersAmount$|AmountEach$|Destination$|Result$|CrewAmount$|BlockerAmount$)|^Affected$|^KeywordDefined$|Present$|^ChangeType$|^SacValid$|^Choices$|^ChangeValid$|^RestrictValid$|^DiscardValid$|^TargetsValid$|^RevealValid$|^AllValid$|^(AttackedTarget|RevealAllValid|TargetValidTargeting|RepeatCards|Activator|Caster|Attacked|AttackingPlayer|CardChoices|RememberAll|CopyForEachCanTarget)$/;
// Parameters whose value the engine reads with defined() (eval.js): players or objects named like "TargetedController".
// DefinedName is a card name ("a Mutavault token"), not a defined object.
const DEFINED = /Defined(?!KW$|Name$)(?<!^Keyword\w*)|^(?:RememberObjects|UnlessPayer|TokenOwner|OptionalDecider|Chooser|RepeatPlayers|Controller|DamageSource|NewController|Object|AlternativeDecider|CloneTarget|StartingWith|ImprintCards|ForgetObjects|TargetingPlayer)$/; // TargetingPlayer: a player reference (ability.js chooseTargets)
const COST = /^(?:Cost|UnlessCost|MayPlayAltManaCost)$/;
const HEADS = { SP: 'api', AB: 'api', DB: 'api', ST: 'api', Mode: 'trig', Event: 'repl' };
const CMP = /^([A-Za-z]+?)(EQ|NE|LT|LE|GT|GE)/;
// Words in Valid expressions that name a kind of object rather than a property ("Card.Self", "Player.Opponent").
const OBJECT_WORDS = new Set(['Card', 'card', 'All', 'Permanent', 'Spell', 'Any', 'Player', 'Opponent', 'You', 'Emblem', 'Ability', 'Activated', 'Triggered', 'Object', 'SpellAbility', 'Effect']);
const COLORS = new Set(['White', 'Blue', 'Black', 'Red', 'Green']);

/** Feature names of one Valid property: "cmcLE2" -> cmc#cmp, "nonLand" -> nonType, "Goblin" -> Type. */
function prop(p, types) {
  let n = p.replace(/^!/, '').split(' ')[0];
  if (!n) return null;
  if (types.has(n) || OBJECT_WORDS.has(n)) return 'Type';
  if (COLORS.has(n)) return 'Color';
  if (/^non/.test(n) && (types.has(n.slice(3)) || COLORS.has(n.slice(3)))) return 'nonType';
  const m = n.match(CMP);
  if (m) return `${m[1]}#cmp`;
  if (/^(not)?named/.test(n)) return n.startsWith('not') ? 'notnamed' : 'named'; // a card name follows
  if (/^ChosenMode[A-Z]/.test(n)) return 'ChosenMode#'; // "ChosenModeMardu"
  if (/^controls[A-Z]/.test(n)) return 'controls';
  if (/^NotedFor[A-Z]/.test(n)) return 'NotedFor'; // a player with cards noted for that word (eval.js, Bookkeeping) // player: "controlsElf_EQ0", the type is checked like any Valid
  return n.replace(/_.*$/, '').replace(/\d.*$/, '');
}

export function validFeats(v, types, out) {
  for (let alt of v.replace(/~/g, '+').split(/,(?! )|&/)) { // ", " belongs to a name (eval.js valid) // '~' is '+' inside a nested Valid ("IsTargeting Valid Permanent.YouCtrl~Other", Orvar)
    const dm = alt.match(/DamagedBy([A-Z][^+]*)/); // "DamagedByGiant.YouCtrl;Wizard.YouCtrl" (Aegar): the sources, each a Valid (eval.js)
    if (dm) { for (const x of dm[1].split(';')) validFeats(x, types, out); alt = alt.replace(dm[0], 'DamagedBy'); }
    const parts = alt.trim().split(/[.+]/), head = parts[0];
    if (head === 'Player' || head === 'Opponent' || head === 'You') { // players: split once after the type, then by '+' (eval.js splitValid); "controlsLegendary.Creature_EQ0" checks its own Valid
      for (const p of alt.trim().slice(head.length + 1).split('+').filter(Boolean)) {
        if (/^controls[A-Z]/.test(p)) { out.add('valid:controls'); validFeats(p.slice(8).replace(/_(EQ|NE|LT|LE|GT|GE)\w+$/, ''), types, out); } else out.add(`valid:${prop(p, types)}`);
      }
      continue;
    }
    for (const p of parts.slice(1)) {
      const n = prop(p, types), ref = p.match(/^!?shares\w+With (\w+)/)?.[1]; // "sharesCreatureTypeWith Convoked": the reference must be known
      if (n) out.add(`valid:${n}`);
      if (ref) out.add(`defined:${ref}`);
    }
    if (parts[0] && !types.has(parts[0]) && !OBJECT_WORDS.has(parts[0]) && !COLORS.has(parts[0])) out.add(`valid:${prop(parts[0], types)}`);
  }
}

/** Features of an amount (Count$…, Remembered$…); svars it names ("/Plus.Y", "Compare CheckGrave GE20") are walked too. */
function countFeats(v, types, out, svars = {}, seen = new Set()) {
  v = v.replace(/^[+-]?(?:CastSA|Spawner)>/, '').replace(/^PlayerCountDefinedRegistered\.Other\$/, 'PlayerCountOpponents$'); // eval.js amount(): the spawner's / cast spell's values, read the same way; the other players
  if (v === 'TriggeredSpellAbility>TargetedObjects$Amount') { out.add('count:TriggeredSpellAbility.TargetedObjects'); return; }
  const m = v.match(/^(\w+)\$(\w*)/);
  if (!m) { if (!/^-?\d+$/.test(v.trim())) out.add('count:?'); return; }
  const te = m[1] === 'Count' && v.match(/^Count\$(This|Last)TurnEntered_[A-Za-z]+(?:_from_[A-Za-z]+)?_([^/ ]+)/); // one feature, plus its Valid
  if (te) { const [vx, fn] = te[2].split('$'); out.add(`count:${te[1]}TurnEntered`); if (fn) out.add(`count:ThisTurnCast.${fn}`); validFeats(vx, types, out); } // "$CardPower": a sum, as with ThisTurnCast
  const tc = m[1] === 'Count' && v.match(/^Count\$ThisTurnCast_([^/ ]+)/); // "Count$ThisTurnCast_Instant.YouCtrl,Sorcery.YouCtrl"
  if (tc) { const [vx, fn] = tc[1].split('$'); out.add('count:ThisTurnCast'); if (fn) out.add(`count:ThisTurnCast.${fn}`); validFeats(vx, types, out); }
  const arg = m[1] === 'Count' && m[2] === 'CastTotalManaSpent' && v.slice(m[0].length).split('/')[0].trim(); // "… Treasure": only mana from Treasures
  const cond = /^PlayerCount\w+$/.test(m[1]) && /^Condition/.test(m[2]) && v.slice(m[0].length).trim().split(/[\s/]/)[0]; // "ConditionGE3 SpellsCastThisTurn": one feature per player number
  if (cond && !/^[A-Z][a-zA-Z]+$/.test(cond)) countFeats(`Count$${cond}`, types, out, svars, seen); // a Count$ seen from each player (eval.js: "ConditionGE2 ThisTurnEntered_Battlefield_Land.YouCtrl")
  else if (cond) out.add(`count:${m[1]}.Condition.${cond}`);
  else if (!te && !tc) out.add(m[1] === 'Count' ? `count:${m[2]}${arg ? `.${arg}` : ''}` : m[1] === 'SVar' ? 'count:SVar' : `count:${m[1]}.${m[2]}`); // SVar$<any name>: its own features are walked below
  if (['Remembered', 'Targeted', 'Imprinted', 'ExiledWith', 'Sacrificed', 'Discarded'].includes(m[1]) && m[2] === 'Valid') validFeats(v.slice(m[0].length).split('/')[0].trim(), types, out);
  if (/^PlayerCount\w+$/.test(m[1]) && /Valid/.test(m[2])) validFeats(v.slice(m[0].length).split('/')[0].trim().replace(/^(,\w+)+\s+/, ''), types, out); // "HighestValid Land.YouCtrl", "…Graveyard,Library,Exile Card…"
  if (m[1] === 'Count' && /^(Valid|LastStateBattlefieldWithFallback|CreaturesAttackedThisTurn)/.test(m[2])) {
    const more = v.slice(m[0].length).match(/^((?:,\w+)+)\s+/); // "ValidGraveyard,Exile …": more zones (eval.js zoneCount)
    if (more) for (const z of more[1].split(',').filter(Boolean)) if (!['Battlefield', 'Graveyard', 'Hand', 'Library', 'Exile', 'Stack', 'Command'].includes(z)) out.add(`count:Valid.${z}`);
    const [expr, fn] = v.slice(m[0].length).replace(/^(,\w+)+\s+/, '').split('/')[0].trim().split('$');
    validFeats(expr, types, out);
    if (fn) out.add(`count:Valid$${fn}`);
  }
  for (const op of v.matchAll(/\/([A-Z][a-z]\w*)(?=\.|$|\s)/g)) out.add(`countop:${op[1]}`); // "/Plus.2", also argument-less "/HalfUp", "/ThirdUp"
  if (m[1] === 'SVar' && m[2] in svars && !seen.has(m[2])) { seen.add(m[2]); countFeats(svars[m[2]], types, out, svars, seen); } // "SVar$Y/Plus.Z"
  // an ability svar named like a type word ("Card.Legendary") is no amount
  for (const w of v.slice(m[0].length).split(/[^A-Za-z0-9_]+|(?<=[a-z])(?:EQ|NE|LT|LE|GT|GE)/)) if (w in svars && !seen.has(w) && !svarParams(svars[w])) { seen.add(w); countFeats(svars[w], types, out, svars, seen); }
}

export function costFeats(v, out, types = null, announced = null) { // announced: the ability's Announce$ ("pay {1}{W} any number of times")
  for (const part of v.trim().split(/\s+(?![^<]*>)/)) {
    if (!part) continue;
    if (/^(?:\d+|X+|[WUBRGCS]|[WUBRG2C]\/[WUBRGP]|[WUBRG]P|[WUBRGC]{2})$/.test(part)) out.add('cost:Mana');
    else out.add(`cost:${part.replace(/<.*$/, '')}`);
    const pay = part.match(/^Mana<[^\\>]*\\(\w+)>$/); // "Mana<0\Exiled>": whose mana cost (game.js payable); NumTimes only in a trigger's cost there
    if (pay && !['Exiled', 'EnchantedCost', announced].includes(pay[1])) out.add(`cost:Mana.${pay[1]}`);
    const m = types && part.match(/^(Sac|Exile|ExileFromGrave|ExileFromHand|ExileCtrlOrGrave|Discard|Return|tapXType|Reveal)<[^/>]*\/([^/>]+)/); // "Sac<1/Permanent.Other+NotDefinedTriggeredAttacker/…>": the choice must be evaluable
    if (m && !/^(CARDNAME|NICKNAME|Hand|Random)$/.test(m[2])) validFeats(m[2].replace(/;/g, ','), types, out);
  }
}

/** Walk one ability/trigger/static/replacement (params) and everything it refers to. */
function walk(p, kind, face, types, out, seen) {
  const [head, name] = Object.entries(p)[0] || [];
  const k = HEADS[head] === 'trig' && kind !== 'trig' ? kind : HEADS[head] || kind;
  const ids = (k === 'static' ? String(name).split(',') : [name]).map(n => `${k}:${n}`); // "Mode$ CantAttack,CantBlock": both modes
  ids.forEach(id => out.add(id));
  for (const [pk, v] of Object.entries(p).slice(1)) {
    if (IGNORE.test(pk)) continue;
    ids.forEach(id => out.add(`${id}.${pk}`));
    if (k === 'repl' && name === 'Moved' && pk === 'ValidCause' && p.Discard !== 'True' && (p.Destination || '').trim() !== 'Battlefield') out.add('repl:Moved.ValidCause.NotDiscard'); // replace.js discardCause: only the cause of a discard
    for (const [, r] of v.matchAll(/[a-z](?:EQ|NE|LT|LE|GT|GE)([A-Z]\w*)/g)) if (r in face.svars && !seen.has(r)) { seen.add(r); countFeats(face.svars[r], types, out, face.svars, seen); } // a Valid comparing with an amount: "Opponent.lifeEQX"
    if (pk === 'CheckOnTriggeredCard') { const [r] = v.trim().split(' '); if (r in face.svars && !seen.has(r)) { seen.add(r); countFeats(face.svars[r], types, out, face.svars, seen); } continue; } // "X GE4"
    const refs = v.split(/[,&]/).map(s => s.trim().replace(/^(?:[\d-]+|Else):/, '').replace(/^[+-](?=[A-Za-z])/, '')); // ResultSubAbilities$ 1-9:DBA,Else:DBB; NumAtt$ +X
    if (!/^(Valid|Affected)/.test(pk) && refs.every(r => r in face.svars)) { // SubAbility$ DBDraw, Execute$ TrigToken, NumCards$ X …; not a Valid that is also an SVar's name (Emrakul, the Exigent Doom: ValidTgts$ Land, SVar:Land)
      const sub = /static/i.test(pk) ? 'static' : /Replacement/.test(pk) ? 'repl' : 'trig';
      for (const r of refs) {
        const sp = svarParams(face.svars[r]);
        if (sp) { if (!seen.has(r)) { seen.add(r); walk(sp, sub, face, types, out, seen); } }
        else countFeats(face.svars[r], types, out, face.svars, seen);
      }
      continue;
    }
    if (/^(?:EQ|NE|LT|LE|GT|GE)?[A-Z]\w*\$/.test(v.trim())) { countFeats(v.trim().replace(/^(?:EQ|NE|LT|LE|GT|GE)(?=[A-Z])/, ''), types, out, face.svars, seen); continue; } // inline amount: "CheckSVar$ Count$…", "LifeAmount$ ExiledWith$CardManaCost"
    const cmp = /Compare$/.test(pk) && v.trim().replace(/^(EQ|NE|LT|LE|GT|GE)/, ''); // "SVarCompare$ GTY": Y is an amount too
    if (cmp && cmp in face.svars && !seen.has(cmp)) { seen.add(cmp); countFeats(face.svars[cmp], types, out, face.svars, seen); continue; }
    if (pk === 'ChooseEach') for (const k of v.split('&').map(x => x.trim())) { if (k === 'Party') out.add('chooseeach:Party'); else validFeats(k, types, out); } // one choice per type
    if (pk === 'Attributes') for (const a of v.split(',')) out.add(`attr:${a.trim()}`); // AlterAttribute: each designation must be known
    if (pk === 'Choices' && (ids.includes('api:Protection') || ids.includes('api:ProtectionAll')) && v.split(',').every(c => /^(AnyColor|colorless|CardType|Artifact|Creature|Enchantment|Land|Planeswalker|Instant|Sorcery)$/.test(c.trim()) || COLORS.has(c.trim()))) continue; // a color list, handled by the effect
    if (pk === 'Valid' && /^Defined\./.test(v.trim())) { // ManaReflected "Valid$ Defined.Imprinted": the colors of those objects (reflected() in mana.js)
      const [h, ...rest] = v.trim().slice(8).split(' ');
      out.add(`reflect:${h}`);
      if (rest.length) validFeats(rest.join(' '), types, out);
    }
    else if (VALID.test(pk)) {
      if (pk === 'ChangeType' && v.startsWith('EACH ')) for (const each of v.slice(5).split(' & ')) validFeats(each, types, out); // "EACH Forest & Plains"
      else validFeats(v, types, out);
      for (const [, r] of v.matchAll(/(?:EQ|NE|LT|LE|GT|GE)([A-Za-z]\w*)/g)) if (r in face.svars && !seen.has(r)) { seen.add(r); countFeats(face.svars[r], types, out, face.svars, seen); } // "cmcLEX": X is an amount
    }
    else if (DEFINED.test(pk)) for (const d of v.split('&').map(x => x.trim().replace(/^Spawner>/, ''))) { // "Remembered & Imprinted", "Imprinted.ExiledWithSource"; Spawner>: the same, read from the spawning trigger (eval.js definedOne)
      if (/^\.\w+,/.test(d)) { for (const x of d.split(',')) if (x.startsWith('.')) validFeats(`Player${x}`, types, out); else out.add(`defined:${x}`); continue; } // ".Chosen,You" (eval.js definedOne)
      const [h, ...rest] = d.split(/[ .,]/);
      out.add(`defined:${h}`);
      if (rest.length && d[h.length] === '.') validFeats(`${/^Player/.test(h) ? 'Player' : 'Card'}.${d.slice(h.length + 1)}`, types, out);
      else if (/^Valid\w*$/.test(h) && d[h.length] === ' ') validFeats(d.slice(h.length + 1), types, out); // "Defined$ Valid Creature.blockedBySource"
    }
    else if (pk === 'Type' && ids.includes('api:ChooseType')) out.add(`typelist:${v.trim()}`);
    else if (pk === 'Mode' && ids.includes('api:SetState')) out.add(`setstate:${v.trim()}`); // Flip, Unspecialize … are not done
    else if (pk === 'TargetType') { for (const x of v.split(',')) if (x.includes('.')) validFeats(x.trim(), types, out); } // "Spell.singleTarget"
    else if (pk === 'DefinedKW') out.add(`definedkw:${v.trim()}`); // Pump: what ChosenColor/ChosenType in KW$ stand for
    else if (pk === 'ChangeController') out.add(`changecontroller:${v.trim()}`); // GainControlVariant: who gets what
    else if (pk === 'Condition' || pk === 'Activation') out.add(`cond:${v.trim()}`);
    else if (pk === 'Duration' || pk === 'PumpDuration') out.add(`duration:${v.trim()}`); // when the effect ends (lasting() in ability.js)
    else if (pk === 'Announce' && p.AB && v.trim() !== 'X' && face.abilities.includes(p)) out.add('announce:ability'); // game.js announce(): spells, and "X" only for activated abilities
    else if (pk === 'AddHiddenKeyword') for (const k of v.split(/\s*&\s*/)) out.add(`kw:HIDDEN ${k.trim()}`);
    else if (pk === 'AddKeyword' || pk === 'KW') for (const k of v.split(/\s*&\s*/)) { if (/^MustBeBlockedBy /.test(k)) { out.add('kw:MustBeBlockedBy'); validFeats(k.slice(16).trim(), types, out); } else out.add(`kw:${k.split(':')[0].replace(/ from .*$/, '')}`); } // granted keywords must work too
    else if (COST.test(pk)) {
      costFeats(v, out, types, p.AB && p.Announce);
      for (const [, r] of v.matchAll(/<([A-Za-z]\w*)[/>]/g)) if (r in face.svars && !seen.has(r)) { seen.add(r); countFeats(face.svars[r], types, out, face.svars, seen); } // "Draw<X/You>": X is an amount
    }
  }
}

/**
 * Features of a card's script, per top-level part: [{id: 'A0' | 'T1' | 'S0' | 'R0' | 'K:Flying' | 'card', feats: Set}].
 * types: every card type and subtype word (typeWords()), to tell types from properties in Valid expressions.
 */
export function scriptParts(block, types) {
  const card = parseScript(block), parts = [];
  if (card.mode) parts.push({ id: 'card', feats: new Set([`mode:${card.mode}`]) });
  card.faces.forEach((f, fi) => {
    const tag = fi ? `${fi}:` : '', add = (id, fn) => { const out = new Set(); fn(out); parts.push({ id: tag + id, feats: out }); };
    f.abilities.forEach((p, i) => add(`A${i}`, o => walk(p, 'api', f, types, o, new Set())));
    f.triggers.forEach((p, i) => add(`T${i}`, o => walk(p, 'trig', f, types, o, new Set())));
    f.statics.forEach((p, i) => add(`S${i}`, o => walk(p, 'static', f, types, o, new Set())));
    f.replacements.forEach((p, i) => add(`R${i}`, o => walk(p, 'repl', f, types, o, new Set())));
    for (const kw of f.keywords) {
      const [full, ...args] = kw.split(':');
      const name = full.replace(/ from .*$/, ''); // "Protection from red" -> Protection
      add(`K:${name}`, o => {
        o.add(`kw:${name}`);
        if (/^(Cumulative upkeep|Echo)$/.test(name) && args[0]) costFeats(args[0], o); // the keyword's cost must be payable
        for (const c of [kwParams(kw)?.Cost, ...kickers([kw]).map(k => k.cost)]) if (c) costFeats(c, o, types); // equip, craft, kicker …: their costs too (Eye of Ojer Taq's craft was never offered)
        if ((name === 'Casualty' || name === 'Devour') && !/^\d+$/.test(args[0])) o.add(`kw:${name} X`); // Ob Nixilis: the copy's loyalty depends on the sacrificed creature
        if (name === 'Backup' && f.svars[args[1]]) walk(svarParams(f.svars[args[1]]), 'api', f, types, o, new Set([args[1]])); // 702.165a: what the target gains
        if (name === 'Gift' && f.svars.GiftAbility) walk(svarParams(f.svars.GiftAbility), 'api', f, types, o, new Set(['GiftAbility'])); // 702.174: the gift itself
        if (name === 'ETBReplacement' && args[4]) validFeats(args[4], types, o); // "ETBReplacement:Other:<svar>:Mandatory:Battlefield:<ValidCard>"
        if (name === 'etbCounter' && args[2]?.includes('$')) walk({ Mode: 'etbCounter', ...Object.fromEntries(args[2].split('|').map(x => x.split('$').map(t => t.trim()))) }, 'kw', f, types, o, new Set()); // replace.js etbCondition: the condition as params
        for (const a of args.flatMap(x => x.split(','))) { const sp = a in f.svars && svarParams(f.svars[a]); if (sp) walk(sp, 'api', f, types, o, new Set([a])); else if (a in f.svars) countFeats(f.svars[a], types, o, f.svars); } // Chapter:3:A,B,C; etbCounter:P1P1:X
      });
    }
  });
  return parts;
}

export const scriptFeatures = (block, types) => new Set(scriptParts(block, types).flatMap(p => [...p.feats]));
/** Features of one ability node alone (not its sub-abilities): what executing just this node needs. */
export function nodeFeatures(p, face, types) {
  const out = new Set();
  walk(p, 'api', face, types, out, new Set(Object.keys(face.svars || {})));
  return out;
}
export const missing = feats => [...feats].filter(f => !supported(f));

/** All type words of the scripts (card types, supertypes, subtypes). */
export function typeWords(cardsText) {
  const t = new Set();
  for (const m of cardsText.matchAll(/^Types:(.*)$/gm)) for (const w of m[1].trim().split(/\s+/)) t.add(w);
  for (const m of cardsText.matchAll(/\bTypes\$ ([^|\n]+)/g)) { const ws = m[1].split(',').map(w => w.trim()); if (ws.includes('Creature')) ws.forEach(w => t.add(w)); } // as db.js: types only an effect gives (Blinkmoth)
  return t;
}

export { params };
