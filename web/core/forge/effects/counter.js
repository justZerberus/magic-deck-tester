// Counter (701.6).
import { effect, affectedObjects } from '../ability.js';
import { counter } from '../../ops.js';
import { ask } from '../../ask.js';
import { ch } from '../../state.js';

// RememberForCounter$: the spell as it was countered (its name, Tibalt's Trickery); remembered where it went, else as it last existed
effect('Counter', ['Defined', 'Destination', 'RememberCountered', 'RememberCounteredCMC', 'RememberForCounter', 'DestinationChoice'], (s, sa, p) => {
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id];
    if (!o || o.zone !== 'stack') continue;
    if (p.RememberCounteredCMC === 'True') sa.rememberedNumber = (sa.rememberedNumber ?? 0) + (o.ability ? 0 : ch(s, o).cmc);
    const [pick] = p.DestinationChoice ? ask(s, { seat: sa.ctrl, kind: 'mode', prompt: `${ch(s, o).name}: wohin?`, options: p.DestinationChoice.split(',').map((d, i) => ({ i, label: { TopOfLibrary: 'oben auf die Bibliothek', BottomOfLibrary: 'unter die Bibliothek' }[d.trim()] || d })), min: 1, max: 1, default: [0] }) : [];
    const choice = p.DestinationChoice?.split(',')[pick]?.trim(); // "on the top or bottom of its owner's library" (Hinder): its caster chooses
    const n = choice ? counter(s, id, sa.id, 'library', { pos: choice === 'BottomOfLibrary' ? 'bottom' : 0 }) : counter(s, id, sa.id, { Exile: 'exile', Hand: 'hand', Library: 'library' }[p.Destination] || 'graveyard');
    if (n && p.RememberCountered === 'True') sa.remembered.push(n.id);
    if (p.RememberForCounter === 'True') sa.remembered.push(n ? n.id : id);
  }
});
