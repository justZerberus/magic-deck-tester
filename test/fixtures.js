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
];

export const db = Object.fromEntries(CARDS.map(x => [key(x.name), x]));
