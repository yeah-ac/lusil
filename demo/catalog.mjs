const examples = [
  ['2HFe1VFPlyQ', '1632335479115-1e3db2cdd262', 'Philip Ho', 'Snow above the lake', ['mountains', 'water']],
  ['5EZC6WCaxnI', '1770380683226-1a72998f01f4', 'Sergei Gussev', 'Pines on rolling hills', ['forest', 'hills']],
  ['1RGXbyZJkqo', '1622298522852-1433fa950fe8', 'Neil Xia', 'Lakeside meadow', ['water', 'hills']],
  ['Mu3AITJoswM', '1652673014312-db623059baec', 'Geoffrey Meyer', 'Clouds over the lake', ['water', 'mountains']],
  ['A6zEkm3Xne0', '1641282359484-d95b6590a6a2', 'Benaja Germann', 'Wooded hillside', ['forest', 'hills']],
  ['qEDFQSOwo7o', '1689628918978-6fd2ea8d81c1', 'Adam Davis', 'Mountain reflections', ['mountains', 'water']],
];

export const site = {
  name: 'Field Notes',
  description: 'Explore six landscapes and a weekend in Paris, then try the Studio decisions behind both albums.',
  url: 'https://demo.lusil.yeah.ac',
  showLocations: true,
  about: 'Field Notes is the sample gallery from the Lusil Studio guide. The six landscape photographs link to their creators on Unsplash. The Paris portraits are AI-generated. The names, dates and map pins are illustrative.\n\nTry Studio uses example results from the local editor. Edits stay in your tab and never affect the public albums.',
  nav: [
    { label: 'All', href: '/all/' }, { label: 'Albums', href: '/albums/' },
    { label: 'Map', href: '/map/' }, { label: 'Themes', href: '/themes/original/' },
    { label: 'Try Studio', href: '/play/' },
  ],
  links: [{ label: 'About', href: '/about/' }, { label: 'Made with Lusil', href: 'https://lusil.yeah.ac/' }],
  footer: 'Landscapes via Unsplash · Fictional Paris portraits',
};

export function demoPhotos() {
  const photos = examples.map(([id, image, author, caption, Keywords]) => {
    const url = w => `https://images.unsplash.com/photo-${image}?fit=crop&w=${w}&h=${w * 2 / 3}&q=85&fm=jpg`;
    return {
      id: `field-notes/${id}`, slug: id, file: url(2400), smallFile: url(900), fileWidth: 2400, smallWidth: 900,
      ExifImageWidth: 2400, ExifImageHeight: 1600, colors: [], Keywords,
      ImageDescription: `${caption} — ${author} / Unsplash`,
      unsplashId: id,
    };
  });
  for (const [slug, caption, minute, latitude, longitude] of [
    ['seine', 'Four friends beside the Seine', '00', 48.861, 2.315],
    ['coffee', 'Friends drinking coffee by the river', '01', 48.8612, 2.3151],
  ]) {
    const file = `/paris/${slug}.jpg`;
    const smallFile = `/paris/${slug}-900.jpg`;
    photos.push({
      id: 'paris/' + slug, slug, file, smallFile, fileWidth: 1536, smallWidth: 900,
      ExifImageWidth: 1536, ExifImageHeight: 1024, colors: ['#795039', '#dcb968', '#394452'],
      ImageDescription: caption + ' · AI-generated portrait',
      Keywords: ['friends', 'autumn', 'Seine', 'France', 'Paris', 'June', 'Maya', 'Leo', 'Finn'],
      date: '15 Oct 2026', time: '13:' + minute, CreateDate: `2026-10-15T13:${minute}:00`,
      latitude, longitude,
    });
  }
  return photos;
}

export function demoStudio(photos) {
  return {
    albums: {
      'field-notes': { title: 'Field Notes', notes: 'Six landscapes from the first import. Snow above the lake was the first pick.' },
      paris: { title: 'A weekend in Paris', notes: 'June, Maya, Leo and Finn by the Seine, one minute apart. These portraits are AI-generated. The names, date and locations are fictional examples.' },
    },
    flags: { [photos[0].smallFile]: 'pick', [photos.at(-1).smallFile]: 'pick' },
    ratings: { [photos[0].smallFile]: 5, [photos.at(-1).smallFile]: 4 },
  };
}
