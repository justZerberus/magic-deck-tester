// Hand-written cards in the engine's normalized shape (Scryfall oracle text).
import { key } from '../web/engine/deck.js';

const c = (name, typeLine, text, o = {}) => ({
  name, layout: o.layout || 'normal', cmc: o.cmc || 0, colorIdentity: o.ci || [], keywords: o.kw || [], legal: o.legal || 'legal',
  faces: o.faces || [{ name, manaCost: o.cost || '', typeLine, text, power: o.p, toughness: o.t, loyalty: o.loy, image: null }],
});

export const CARDS = [
  c('Forest', 'Basic Land — Forest', '({T}: Add {G}.)', { ci: ['G'] }),
  c('Mountain', 'Basic Land — Mountain', '({T}: Add {R}.)', { ci: ['R'] }),
  c('Island', 'Basic Land — Island', '({T}: Add {U}.)', { ci: ['U'] }),
  c('Sol Ring', 'Artifact', '{T}: Add {C}{C}.', { cost: '{1}' }),
  c('Mana Vault', 'Artifact', "Mana Vault doesn't untap during your untap step.\nAt the beginning of your upkeep, you may pay {4}. If you do, untap Mana Vault.\nAt the beginning of your draw step, if Mana Vault is tapped, it deals 1 damage to you.\n{T}: Add {C}{C}{C}.", { cost: '{1}' }),
  c('Command Tower', 'Land', "{T}: Add one mana of any color in your commander's color identity."),
  c('Stomping Ground', 'Land — Mountain Forest', "({T}: Add {R} or {G}.)\nAs this land enters, you may pay 2 life. If you don't, it enters tapped.", { ci: ['R', 'G'] }),
  c('Rootbound Crag', 'Land', 'This land enters tapped unless you control a Mountain or a Forest.\n{T}: Add {R} or {G}.', { ci: ['R', 'G'] }),
  c('Evolving Wilds', 'Land', '{T}, Sacrifice Evolving Wilds: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.'),
  c('Llanowar Elves', 'Creature — Elf Druid', '{T}: Add {G}.', { cost: '{G}', p: '1', t: '1', ci: ['G'] }),
  c('Raging Goblin', 'Creature — Goblin Berserker', 'Haste', { cost: '{R}', p: '1', t: '1', kw: ['Haste'], ci: ['R'] }),
  c('Phyrexian Arena', 'Enchantment', 'At the beginning of your upkeep, you draw a card and lose 1 life.', { cost: '{1}{B}{B}' }),
  c('Impact Tremors', 'Enchantment', 'Whenever a creature you control enters, Impact Tremors deals 1 damage to each opponent.', { cost: '{1}{R}', ci: ['R'] }),
  c('Rampant Growth', 'Sorcery', 'Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.', { cost: '{1}{G}', ci: ['G'] }),
  c('Divination', 'Sorcery', 'Draw two cards.', { cost: '{2}{U}', ci: ['U'] }),
  c('Lightning Bolt', 'Instant', 'Lightning Bolt deals 3 damage to any target.', { cost: '{R}', ci: ['R'] }),
  c('Krenko, Mob Boss', 'Legendary Creature — Goblin Warrior', '{T}: Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control.', { cost: '{2}{R}{R}', p: '3', t: '3', ci: ['R'] }),
  c('Grim Monolith', 'Artifact', "Grim Monolith doesn't untap during your untap step.\n{T}: Add {C}{C}{C}.\n{4}: Untap Grim Monolith.", { cost: '{2}' }),
  c('Goblin Instigator', 'Creature — Goblin Rogue', 'When this creature enters, create a 1/1 red Goblin creature token.', { cost: '{1}{R}', p: '1', t: '1', ci: ['R'] }),
  c('Ruby Medallion', 'Artifact', 'Red spells you cast cost {1} less to cast.', { cost: '{2}' }),
  c('Goblin Chieftain', 'Creature — Goblin', 'Haste\nOther Goblin creatures you control get +1/+1 and have haste.', { cost: '{1}{R}{R}', p: '2', t: '2', kw: ['Haste'], ci: ['R'] }),
  c('Bonesplitter', 'Artifact — Equipment', 'Equipped creature gets +2/+0.\nEquip {1}', { cost: '{1}' }),
  c('Rancor', 'Enchantment — Aura', "Enchant creature\nEnchanted creature gets +2/+0 and has trample.\nWhen Rancor is put into a graveyard from the battlefield, return Rancor to its owner's hand.", { cost: '{G}', ci: ['G'] }),
  c('Thalia, Guardian of Thraben', 'Legendary Creature — Human Soldier', 'First strike\nNoncreature spells cost {1} more to cast.', { cost: '{1}{W}', p: '2', t: '1', kw: ['First strike'], ci: ['W'] }),
  c('Faithless Looting', 'Sorcery', 'Draw two cards, then discard two cards.\nFlashback {2}{R}', { cost: '{R}', ci: ['R'] }),
  c('Cathartic Reunion', 'Sorcery', 'As an additional cost to cast this spell, discard two cards.\nDraw three cards.', { cost: '{1}{R}', ci: ['R'] }),
  c("Kolaghan's Command", 'Instant', "Choose two —\n• Return target creature card from your graveyard to your hand.\n• Target player discards a card.\n• Destroy target artifact.\n• Kolaghan's Command deals 2 damage to any target.", { cost: '{1}{B}{R}', ci: ['B', 'R'] }),
  c('Wrath of God', 'Sorcery', "Destroy all creatures. They can't be regenerated.", { cost: '{2}{W}{W}', ci: ['W'] }),
  c('Jaws, Relentless Predator', 'Legendary Creature — Shark', 'Trample, haste\nWhenever Jaws deals combat damage to a player, create that many Blood tokens.\nWhenever a noncreature artifact is sacrificed or destroyed, Jaws deals 1 damage to each opponent.', { cost: '{3}{R}{R}', p: '5', t: '5', kw: ['Trample', 'Haste'], ci: ['R'] }),
  c('Hero of Bladehold', 'Creature — Human Knight', 'Battle cry (Whenever this creature attacks, each other attacking creature gets +1/+0 until end of turn.)\nWhenever this creature attacks, create two 1/1 white Soldier creature tokens that are tapped and attacking.', { cost: '{2}{W}{W}', p: '3', t: '4', ci: ['W'] }),
  c('Thriving Bluff', 'Land', 'This land enters tapped. As it enters, choose a color other than red.\n{T}: Add {R} or one mana of the chosen color.', { ci: ['R'] }),
  c('Black Lotus', 'Artifact', '{T}, Sacrifice Black Lotus: Add three mana of any one color.', { cost: '{0}', legal: 'banned' }),
  // round 4: real oracle texts of popular cards whose effects must run on their own
  c('Chrome Mox', 'Artifact', "Imprint — When this artifact enters, you may exile a nonartifact, nonland card from your hand.\n{T}: Add one mana of any of the exiled card's colors.", { cost: '{0}' }),
  c('Mox Diamond', 'Artifact', "If this artifact would enter, you may discard a land card instead. If you do, put this artifact onto the battlefield. If you don't, put it into its owner's graveyard.\n{T}: Add one mana of any color.", { cost: '{0}' }),
  c('Brainstorm', 'Instant', 'Draw three cards, then put two cards from your hand on top of your library in any order.', { cost: '{U}', ci: ['U'] }),
  c('Doubling Season', 'Enchantment', 'If an effect would create one or more tokens under your control, it creates twice that many of those tokens instead.\nIf an effect would put one or more counters on a permanent you control, it puts twice that many of those counters on that permanent instead.', { cost: '{4}{G}', ci: ['G'] }),
  c('Blasphemous Act', 'Sorcery', 'This spell costs {1} less to cast for each creature on the battlefield.\nBlasphemous Act deals 13 damage to each creature.', { cost: '{8}{R}', ci: ['R'] }),
  c('Sylvan Library', 'Enchantment', 'At the beginning of your draw step, you may draw two additional cards. If you do, choose two cards in your hand drawn this turn. For each of those cards, pay 4 life or put the card on top of your library.', { cost: '{1}{G}', ci: ['G'] }),
  c("Jeska's Will", 'Sorcery', "Choose one. If you control a commander as you cast this spell, you may choose both instead.\n• Add {R} for each card in target opponent's hand.\n• Exile the top three cards of your library. You may play them this turn.", { cost: '{2}{R}', ci: ['R'] }),
  c("Urza's Saga", 'Enchantment Land — Urza\'s Saga', '(As this Saga enters and after your draw step, add a lore counter. Sacrifice after III.)\nI — This Saga gains "{T}: Add {C}."\nII — This Saga gains "{2}, {T}: Create a 0/0 colorless Construct artifact creature token with \'This token gets +1/+1 for each artifact you control.\'"\nIII — Search your library for an artifact card with mana cost {0} or {1}, put it onto the battlefield, then shuffle.'),
  c('Animate Dead', 'Enchantment — Aura', 'Enchant creature card in a graveyard\nWhen this Aura enters, if it\'s on the battlefield, it loses "enchant creature card in a graveyard" and gains "enchant creature put onto the battlefield with this Aura." Return enchanted creature card to the battlefield under your control and attach this Aura to it. When this Aura leaves the battlefield, that creature\'s controller sacrifices it.\nEnchanted creature gets -1/-0.', { cost: '{1}{B}', ci: ['B'] }),
  c('Panharmonicon', 'Artifact', 'If an artifact or creature entering causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time.', { cost: '{4}' }),
  c('Clone', 'Creature — Shapeshifter', 'You may have this creature enter as a copy of any creature on the battlefield.', { cost: '{3}{U}', p: '0', t: '0', ci: ['U'] }),
  c('Laboratory Maniac', 'Creature — Human Wizard', 'If you would draw a card while your library has no cards in it, you win the game instead.', { cost: '{2}{U}', p: '2', t: '2', ci: ['U'] }),
  c('Cabal Ritual', 'Instant', 'Add {B}{B}{B}.\nThreshold — Add {B}{B}{B}{B}{B} instead if there are seven or more cards in your graveyard.', { cost: '{1}{B}', ci: ['B'] }),
  c('Ojer Axonil, Deepest Might // Temple of Power', '', '', { layout: 'transform', ci: ['R'], faces: [
    { name: 'Ojer Axonil, Deepest Might', manaCost: '{2}{R}{R}', typeLine: 'Legendary Creature — God', text: "Trample\nIf a red source you control would deal an amount of noncombat damage less than Ojer Axonil's power to an opponent, that source deals damage equal to Ojer Axonil's power instead.\nWhen Ojer Axonil dies, return it to the battlefield tapped and transformed under its owner's control.", power: '4', toughness: '4', image: null },
    { name: 'Temple of Power', manaCost: '', typeLine: 'Land', text: '(Transforms from Ojer Axonil, Deepest Might.)\n{T}: Add {R}.\n{2}{R}, {T}: Transform this land. Activate only if red sources you controlled dealt 4 or more noncombat damage this turn and only as a sorcery.', image: null }] }),
  c('Torbran, Thane of Red Fell', 'Legendary Creature — Dwarf Noble', 'If a red source you control would deal damage to an opponent or a permanent an opponent controls, it deals that much damage plus 2 instead.', { cost: '{1}{R}{R}{R}', p: '2', t: '4', ci: ['R'] }),
  c('The Reaver Cleaver', 'Legendary Artifact — Equipment', 'Equipped creature gets +1/+1 and has trample and "Whenever this creature deals combat damage to a player or planeswalker, create that many Treasure tokens."\nEquip {3}', { cost: '{2}{R}', ci: ['R'] }),
  c('Nykthos, Shrine to Nyx', 'Legendary Land', '{T}: Add {C}.\n{2}, {T}: Choose a color. Add an amount of mana of that color equal to your devotion to that color. (Your devotion to a color is the number of mana symbols of that color in the mana costs of permanents you control.)'),
];

export const db = Object.fromEntries(CARDS.map(x => [key(x.name), x]));
