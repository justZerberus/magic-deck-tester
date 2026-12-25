// Pump / PumpAll: +N/+N and keywords until end of turn (layer 6 and 7c, 613; 611.2c locks the affected set).
import { effect, affectedObjects, affectedPlayers, atEOT, lasting, allValid } from '../ability.js';
import { amount, valid, chosenOf, defined } from '../eval.js';
import { isPlayerRef, seatOf } from '../../ops.js';
import { obj } from '../../zones.js';
import { ask } from '../../ask.js';
import { ch, hasKw } from '../../state.js';
import { int } from '../../rng.js';
import { sharedKeywords } from '../../statics.js';

const COLOR_WORD = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
/** KW$ with DefinedKW$ ChosenColor/ChosenType: "hexproof from that color", "landwalk of the chosen type". */
const keywordsOf = (s, sa, p) => atRandom(s, p, p.KW.split(/\s*&\s*/).flatMap(k => (p.DefinedKW === 'ChosenColor' ? k.replace(/ChosenColor/g, COLOR_WORD[chosenOf(s, sa).color] ?? 'ChosenColor')
  : p.DefinedKW === 'ChosenType' ? k.replace(/ChosenType/g, chosenOf(s, sa).type ?? 'ChosenType')
  : p.DefinedKW && /PlayerUID_ChosenPlayerUID/.test(k) ? defined(s, sa, p.DefinedKW).filter(isPlayerRef).map(r => k.replace('PlayerUID_ChosenPlayerUID', r).replace('ChosenPlayerName', s.players[seatOf(r)].name)) // "protection from each of those opponents" (702.16i)
  : k)));
/** RandomKeyword$: "gains one of those at random" (seeded); RandomKWNum$ of them, all different. */
const atRandom = (s, p, kws) => { if (p.RandomKeyword !== 'True') return kws; const pool = [...kws]; return Array.from({ length: Math.min(+(p.RandomKWNum || 1), pool.length) }, () => pool.splice(int(s, pool.length), 1)[0]); };

function pump(s, sa, p, ids) {
  const zone = (p.PumpZone || 'Battlefield').toLowerCase();
  ids = ids.filter(id => s.objs[id]?.zone === zone);
  if (!ids.length) return;
  const n = (v, id, stat) => (v === 'Double' ? ch(s, s.objs[id])[stat] ?? 0 : amount(s, sa, v ?? 0)); // "double its power": +X where X is its power (701.10)
  const mod = { AddPower: n(p.NumAtt, ids[0], 'p'), AddToughness: n(p.NumDef, ids[0], 't') };
  if (p.KW) mod.AddKeyword = keywordsOf(s, sa, p);
  if (p.DefinedLandwalk) mod.AddKeyword = [...(mod.AddKeyword || []), ...new Set(defined(s, sa, p.DefinedLandwalk).flatMap(r => (obj(s, r) ? ch(s, obj(s, r)).subtypes : [])).filter(t => ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(t)).map(t => `Landwalk:${t}`))]; // "landwalk of each of the land types of the sacrificed land" (Excavator); shortcut: basic land types only, widen for Urza's or Desert walk
  if (p.CanBlockAmount) mod.CanBlockAmount = amount(s, sa, p.CanBlockAmount); // "can block an additional creature this turn" (509.1a)
  if (p.CanBlockAny === 'True') mod.CanBlockAny = true; // "can block any number of creatures this turn" (Blaze of Glory)
  if (p.LeaveBattlefield === 'Exile') for (const id of ids) s.objs[id].exileOnLeave = true; // "if it would leave the battlefield, exile it instead" (Dreams of the Dead)
  if (p.KWChoice) { const ks = p.KWChoice.split(','); mod.AddKeyword = [...(mod.AddKeyword || []), ks[ask(s, { seat: sa.ctrl, kind: 'mode', prompt: 'Fähigkeit wählen', options: ks.map((k, i) => ({ i, label: k })), min: 1, max: 1, default: [0] })[0]]]; }
  const last = lasting(s, sa, p.Duration);
  if (p.NumAtt === 'Double' || p.NumDef === 'Double') for (const id of ids) s.effects.push({ ts: s.ts++, ids: [id], mod: { ...mod, AddPower: n(p.NumAtt, id, 'p'), AddToughness: n(p.NumDef, id, 't') }, ...last });
  else s.effects.push({ ts: s.ts++, ids, mod, ...last });
  atEOT(s, sa, p.AtEOT, ids);
}

// CounterNum$: a stray param in Arwen, Mortal Queen's script, Forge's Pump ignores it
effect('Pump', ['DefinedLandwalk', 'CounterNum', 'NumAtt', 'NumDef', 'KW', 'KWChoice', 'Defined', 'Duration', 'AtEOT', 'DefinedKW', 'CanBlockAmount', 'CanBlockAny', 'LeaveBattlefield', 'ReplaceDyingDefined', 'RememberPumped', 'RandomKeyword', 'RandomKWNum', 'ValidCard', 'ThisDefinedAndTgts', 'SharedKeywordsZone', 'SharedRestrictions'], (s, sa, p) => { // ValidCard$ Card.Self (Lightning Mare): Forge ignores it, the default is the source
  if (p.SharedKeywordsZone && p.KW) { const kw = sharedKeywords(s, sa, p, p.KW.split(/\s*&\s*/)).join(' & '); if (!kw && !p.NumAtt && !p.NumDef) return; p = { ...p, KW: kw || undefined }; } // as PumpAll (Majestic Myriarch)
  const players = affectedPlayers(s, sa, p, 'Self'); // "you gain protection from everything": keywords of players (statics.js playerKeywords)
  if (players.length && p.KW) s.effects.push({ ts: s.ts++, ids: [], players, mod: { AddKeyword: keywordsOf(s, sa, p) }, ...lasting(s, sa, p.Duration) });
  const pumped = [...new Set([...affectedObjects(s, sa, p), ...(p.ThisDefinedAndTgts ? defined(s, sa, p.ThisDefinedAndTgts).filter(r => !isPlayerRef(r) && s.objs[r]?.zone === 'battlefield') : [])])]; // "it and up to one other target creature" (Ballroom Brawlers)
  pump(s, sa, p, pumped);
  if (p.RememberPumped === 'True') sa.remembered.push(...pumped);
  const dying = p.ReplaceDyingDefined && defined(s, sa, p.ReplaceDyingDefined).filter(r => !isPlayerRef(r)); // "if that creature would die this turn, exile it instead" (614.1a, zones.js); before the SBA that kills it
  if (dying?.length) s.effects.push({ ts: s.ts++, ids: [], mod: {}, until: 'eot', exileIfDies: dying });
});
effect('PumpAll', ['NumAtt', 'NumDef', 'KW', 'ValidCards', 'Defined', 'Duration', 'AtEOT', 'SharedKeywordsZone', 'SharedRestrictions'], (s, sa, p) => {
  if (p.SharedKeywordsZone && p.KW) { // "gain first strike if a creature you control has first strike; the same for flying, …" (Odric, Lunarch Marshal)
    const kw = sharedKeywords(s, sa, p, p.KW.split(/\s*&\s*/)).join(' & '); // in that zone (Bleeding Effect: your graveyard)
    if (!kw && !p.NumAtt && !p.NumDef) return;
    p = { ...p, KW: kw || undefined };
  }
  pump(s, sa, p, allValid(s, sa, p));
});

/** "Target creature loses flying until end of turn" (Forge Debuff). */
effect('Debuff', ['Keywords', 'Defined', 'Duration', 'AllSuffixKeywords'], (s, sa, p) => {
  const ids = affectedObjects(s, sa, p).filter(id => s.objs[id]?.zone === 'battlefield');
  // AllSuffixKeywords$ walk: "loses all landwalk abilities" (Hammerheim); shortcut: the ones it has now, not landwalk gained later this turn
  const kws = p.AllSuffixKeywords ? [...new Set(ids.flatMap(id => ch(s, s.objs[id]).keywords.filter(k => k.split(':')[0].endsWith(p.AllSuffixKeywords))))] : p.Keywords.split(/\s*&\s*/);
  if (ids.length && kws.length) s.effects.push({ ts: s.ts++, ids, mod: { RemoveKeyword: kws }, ...lasting(s, sa, p.Duration) });
});
