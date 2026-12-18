import index from './scores.json';
import { matchesSearch } from './lib.js';

// Quantised cosine scores from Studio's CLIP worker, in sample slug order.
// Exact phrases use their own embedding; combine shorter matches for new queries.
const aliases = new Map(Object.entries({
  mountain:'mountains', snowy:'snow', lakes:'lake', reflection:'reflections',
  tree:'trees', hill:'hills', friend:'friends', cup:'cups', people:'people',
  persons:'people', smiling:'smiling', smiles:'smiling', laughing:'laughing',
  woodland:'forest', pines:'pine forest', cloudy:'clouds', grassy:'grass',
  foggy:'fog', misty:'mist', fall:'autumn', parisian:'paris', eiffel:'eiffel tower',
  drinking:'drinks', rock:'rocks', rivers:'river', lakefront:'shore',
}));
export function describe(photos, query) {
  const text = query.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const terms = Object.hasOwn(index.scores,text) ? [text] :
    [...new Set(text.split(' ').map(w => aliases.get(w) || w).filter(w => Object.hasOwn(index.scores,w)))];
  if (!terms.length) return photos.filter(p => matchesSearch(p,query));
  const score = p => terms.reduce((n,t) => n + index.scores[t][index.keys.indexOf(p.key)], 0);
  return [...photos].sort((a,b) => score(b) - score(a));
}
