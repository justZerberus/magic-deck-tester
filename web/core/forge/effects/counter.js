// Counter (701.6).
import { effect, affectedObjects } from '../ability.js';
import { counter, destroy } from '../../ops.js';
import { ask } from '../../ask.js';
import { ch } from '../../state.js';

// RememberForCounter$: the spell as it was countered (its name, Tibalt's Trickery); remembered where it went, else as it last existed
effect('Counter', ['Defined', 'Destination', 'RememberCounteredSA', 'RememberCountered', 'RememberCounteredCMC', 'RememberForCounter', 'DestinationChoice', 'DestroyPermanent'], (s, sa, p) => {
  for (const id of affectedObjects(s, sa, p)) {
    const o = s.objs[id];
    if (!o || o.zone !== 'stack') continue;
    const host = o.ability ? o.src : null; // DestroyPermanent$: "counter target ability … and destroy its source" (Ravager Wurm)
    if (p.RememberCounteredCMC === 'True') sa.rememberedNumber = (sa.rememberedNumber ?? 0) + (o.ability ? 0 : ch(s, o).cmc);
    const [pick] = p.DestinationChoice ? ask(s, { seat: sa.ctrl, kind: 'mode', prompt: `${ch(s, o).name}: wohin?`, options: p.DestinationChoice.split(',').map((d, i) => ({ i, label: { TopOfLibrary: 'oben auf die Bibliothek', BottomOfLibrary: 'unter die Bibliothek' }[d.trim()] || d })), min: 1, max: 1, default: [0] }) : [];
    const choice = p.DestinationChoice?.split(',')[pick]?.trim(); // "on the top or bottom of its owner's library" (Hinder): its caster chooses
    const n = choice ? counter(s, id, sa.id, 'library', { pos: choice === 'BottomOfLibrary' ? 'bottom' : 0 }) : counter(s, id, sa.id, { Exile: 'exile', Hand: 'hand', Library: 'library' }[p.Destination] || 'graveyard');
    if (n && p.RememberCountered === 'True') sa.remembered.push(n.id);
    if (p.RememberCounteredSA === 'True' && s.objs[id]?.zone !== 'stack') sa.remembered.push(n ? n.id : id); // "for each spell and ability countered this way" (Glen Elendra's Answer)
    if (p.RememberForCounter === 'True') sa.remembered.push(n ? n.id : id);
    if (p.DestroyPermanent === 'True' && host != null) destroy(s, host, false, sa.ctrl);
  }
});
