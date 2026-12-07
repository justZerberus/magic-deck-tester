// What the engine implements of Forge's script language. Engine modules register their features here
// (see features.js for the names). "api:*.SubAbility" means: this parameter works for every effect type.
export const SUPPORTED = new Set();

export const support = (...feats) => { for (const f of feats) SUPPORTED.add(f); };

export const supported = f => SUPPORTED.has(f) || SUPPORTED.has(f.replace(/^(\w+):[^.]+\./, '$1:*.'));
