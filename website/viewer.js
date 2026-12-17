const strip = document.querySelector('.strip');
const buttons = Array.from(strip.querySelectorAll('button'));
function select(index) {
  buttons.forEach((button, i) => {
    button.setAttribute('aria-pressed', String(i === index));
    document.getElementById(button.getAttribute('aria-controls')).hidden = i !== index;
  });
}
buttons.forEach((button, i) => {
  button.onclick = () => select(i);
  button.onkeydown = event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const next = (i + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next].focus();
    select(next);
  };
});
strip.hidden = false;
