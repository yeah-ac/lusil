const button = document.querySelector('aside button');
const contents = document.querySelector('#contents');
const search = contents.querySelector('input');
const empty = contents.querySelector('[role=status]');
const mobile = matchMedia('(max-width: 800px)');
const topics = Array.from(contents.querySelectorAll('nav a'), link => {
  const section = document.querySelector(link.hash);
  return { link, section, text: (link.textContent + ' ' + section.textContent).toLowerCase() };
});

function toggle(open) {
  button.hidden = !mobile.matches;
  button.setAttribute('aria-expanded', String(open));
  contents.hidden = mobile.matches && !open;
}
toggle(false);
mobile.addEventListener('change', () => toggle(false));
button.onclick = () => toggle(contents.hidden);
contents.addEventListener('keydown', event => {
  if (event.key === 'Escape' && mobile.matches && !search.value) {
    toggle(false);
    button.focus();
  }
});

search.parentElement.hidden = false;
search.oninput = () => {
  const terms = search.value.toLowerCase().trim().split(/\s+/);
  for (const { link, text } of topics) link.hidden = !terms.every(term => text.includes(term));
  for (const heading of contents.querySelectorAll('strong')) heading.hidden = !!search.value.trim();
  empty.hidden = topics.some(({ link }) => !link.hidden);
};
for (const { link } of topics) link.onclick = () => toggle(false);

let current;
function highlight() {
  const active = topics.findLast(({ section }) => section.getBoundingClientRect().top <= 110) || topics[0];
  if (current === active) return;
  current?.link.removeAttribute('aria-current');
  active.link.setAttribute('aria-current', 'location');
  current = active;
}
document.addEventListener('scroll', highlight, { passive: true });
highlight();
