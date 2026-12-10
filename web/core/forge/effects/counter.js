// Counter (701.6).
import { effect, affectedObjects } from '../ability.js';
import { counter } from '../../ops.js';
import { ch } from '../../state.js';

// RememberForCounter$: the spell as it was countered (its name, Tibalt's Trickery); remembered where it went, else as it last existed
effect('Counter', ['Defined', 'Destination', 'RememberCountered', 'RememberCounteredCMC', 'RememberForCounter'], (s, sa, p) => {
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id];
    if (!o || o.zone !== 'stack') continue;
    if (p.RememberCounteredCMC === 'True') sa.rememberedNumber = (sa.rememberedNumber ?? 0) + (o.ability ? 0 : ch(s, o).cmc);
    const n = counter(s, id, sa.id, { Exile: 'exile', Hand: 'hand', Library: 'library' }[p.Destination] || 'graveyard');
    if (n && p.RememberCountered === 'True') sa.remembered.push(n.id);
    if (p.RememberForCounter === 'True') sa.remembered.push(n ? n.id : id);
  }
});
