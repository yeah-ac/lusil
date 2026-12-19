// Initial view only. Following a guide link never changes the visitor's edits.
export const destinations = {
  album: { album: 'field-notes' },
  review: { photo: '2HFe1VFPlyQ', target: '.cover' },
  similar: { view: 'similar' },
  people: { view: 'people' },
  june: { view: 'people', person: 'June', photo: 'coffee' },
  tags: { view: 'tags' },
  suggestions: { photo: 'coffee', target: '.inspector-body .field-group' },
  map: { view: 'map', photo: 'coffee' },
  describe: { query: 'friends drinking coffee', photo: 'coffee' },
  themes: { view: 'settings', target: '.options h2:last-of-type' },
  publish: { view: 'settings' },
};

// Browsers carry the old fragment across the /studio/ → /play/ redirect.
export const chapters = {
  import: 'album', review: 'review', people: 'june', suggestions: 'suggestions',
  describe: 'describe', themes: 'themes', publish: 'publish',
};

export function resolveBookmark(url) {
  const chapter = url.hash.slice(1).toLowerCase();
  if (!Object.hasOwn(chapters, chapter)) return false;
  url.searchParams.set('view', chapters[chapter]);
  url.hash = '';
  return true;
}
