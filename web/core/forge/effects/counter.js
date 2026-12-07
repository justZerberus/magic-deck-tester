// Counter (701.6).
import { effect, affectedObjects } from '../ability.js';
import { counter } from '../../ops.js';
import { move } from '../../zones.js';

effect('Counter', ['Defined', 'Destination', 'RememberCountered'], (s, sa, p) => {
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id];
    if (!o || o.zone !== 'stack') continue;
    if (p.Destination && !o.ability) move(s, id, { Exile: 'exile', Hand: 'hand', Library: 'library', Graveyard: 'graveyard' }[p.Destination] || 'graveyard');
    else counter(s, id);
  }
});
