// Player decisions by deterministic replay (docs/PLAN.md §2.2).
// Engine code calls ask(s, q). During act() the answers given so far are replayed in order; when they run out,
// ask throws Ask, act() stores the question in s.decision and the next answer replays the whole unit from its base.

export class Ask extends Error {
  constructor(q) { super(`decision: ${q.kind}`); this.q = q; }
}
export class Illegal extends Error {}
/** An answer the question doesn't allow: the action is rejected, never read as "no legal choice". */
export class BadAnswer extends Illegal {}

const rt = { answers: [], i: 0, auto: false };

/** Run fn with these answers; auto: answer everything with its default (simulations, tests). */
export function withAnswers(answers, fn, auto = false) {
  const prev = { ...rt };
  Object.assign(rt, { answers, i: 0, auto });
  try { return fn(); } finally { Object.assign(rt, prev); }
}

export const answersUsed = () => rt.i;

/**
 * Ask a player. q: {seat, kind, prompt, default, ...kind-specific}. Kinds and answers:
 *   choose  {options: [ref], min, max}      -> [ref]        (targets, cards, permanents, players)
 *   mode    {options: [{i, label}], min, max} -> [i]
 *   number  {min, max}                      -> integer      (X)
 *   yesno   {}                              -> boolean
 *   pay     {cost, sources, plan}           -> [{id, opt}]  (mana sources to tap)
 *   attackers {options: [{id, targets}]}    -> [{id, target}]
 *   blockers  {options: [{id, attackers}]}  -> [{id, attacker}]
 *   damage  {amount, recipients, lethal}    -> {ref: n}
 *   order   {options: [ref]}                -> [ref] (all, in order)
 *   name    {options: [name]}               -> name  (free text, options are suggestions; 201.3 any card name)
 *   look    {options: [ref]}                -> true         (hidden cards shown to this player only, e.g. "look at a hand")
 *   manual  {text, why, auto, src}          -> [edit] | true | 'auto'  (manual.js: do it by hand; repeats until true/'auto')
 * A choose/mode question with no real choice (exactly min = max options) is answered without asking.
 */
export function ask(s, q) {
  if (s.players[q.seat]?.dummy || s.players[q.seat]?.lost || s.over) return q.default; // goldfish opponents decide nothing; 800.4a: nor players who left, nor anyone once the game is over (an open ask hid the menu, CI e2e)
  if ((q.kind === 'choose' || q.kind === 'mode') && q.min === q.max && q.options.length === q.min) return q.options.map(o => o.i ?? o);
  if (q.kind === 'choose' && q.max === 0) return [];
  if (rt.i < rt.answers.length) {
    const a = rt.answers[rt.i++];
    if (a.seat !== q.seat) throw new BadAnswer(`Antwort von Platz ${a.seat}, gefragt ist Platz ${q.seat}`);
    check(q, a.value);
    return Array.isArray(a.value) ? [...a.value] : a.value; // a copy: engine code may change it (TwoPiles remembered a pile, Fuzz 77), the journal must stay as answered
  }
  if (rt.auto) { rt.answers.push({ seat: q.seat, value: q.default }); rt.i++; return Array.isArray(q.default) ? [...q.default] : q.default; }
  throw new Ask(q);
}

const same = (a, b) => String(a) === String(b);
const inOpts = (opts, v) => opts.some(o => same(o.i ?? o, v));

function check(q, v) {
  const bad = msg => { throw new BadAnswer(`${q.prompt || q.kind}: ${msg}`); };
  switch (q.kind) {
    case 'choose': case 'mode':
      if (!Array.isArray(v) || v.length < q.min || v.length > q.max) bad(`${q.min}–${q.max} wählen`);
      if (new Set(v.map(String)).size !== v.length) bad('doppelt gewählt');
      if (!v.every(x => inOpts(q.options, x))) bad('ungültige Wahl');
      if (q.distinct && q.distinct(v)) bad(q.distinct(v));
      break;
    case 'order':
      if (!Array.isArray(v) || v.length !== q.options.length || !q.options.every(o => v.some(x => same(x, o.i ?? o)))) bad('alle ordnen');
      break;
    case 'number':
      if (!Number.isInteger(v) || v < q.min || v > q.max) bad(`Zahl von ${q.min} bis ${q.max}`);
      break;
    case 'yesno':
      if (typeof v !== 'boolean') bad('ja oder nein');
      break;
    case 'name':
      if (typeof v !== 'string' || !v.trim() || v.length > 200) bad('Kartenname eingeben');
      break;
    case 'look':
      if (v !== true) bad('bestätigen');
      break;
    case 'manual':
      if (v !== true && !(q.auto && v === 'auto') && !Array.isArray(v)) bad('Erledigt, automatisch oder Änderungen');
      break;
  }
  if (q.validate) { const err = q.validate(v); if (err) bad(err); }
}
