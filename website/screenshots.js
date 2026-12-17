const links = [...document.querySelectorAll('main a[href^="/studio/"]')];
const screens = links.map(link => link.querySelector('img')).filter(Boolean);

if (screens.length && typeof HTMLDialogElement !== 'undefined') {
  const viewer = document.createElement('dialog');
  viewer.className = 'viewer';
  viewer.setAttribute('aria-label', 'Studio screenshots');
  viewer.innerHTML = `
    <div class="viewer-stage" tabindex="0" aria-label="Screenshot" role="region">
      <img draggable="false" alt="">
    </div>
    <div class="viewer-tools">
      <button type="button" aria-label="Previous screenshot">←</button>
      <span aria-live="polite"></span>
      <button type="button" aria-label="Next screenshot">→</button>
      <button type="button" aria-label="Zoom out">−</button>
      <button type="button" aria-label="Fit to window">Fit</button>
      <button type="button" aria-label="Zoom in">+</button>
      <button type="button" aria-label="Close screenshot" autofocus>×</button>
    </div>`;
  document.body.append(viewer);
  const stage = viewer.querySelector('.viewer-stage');
  const image = viewer.querySelector('img');
  const count = viewer.querySelector('span');
  const [prev, next, minus, fit, plus, close] = viewer.querySelectorAll('button');
  let index, scale, opener, openerTop;

  function zoom(value, x = stage.clientWidth / 2, y = stage.clientHeight / 2) {
    // Keep the part being inspected under the pointer as the image grows.
    const u = (stage.scrollLeft + x - image.offsetLeft) / image.offsetWidth;
    const v = (stage.scrollTop + y - image.offsetTop) / image.offsetHeight;
    scale = Math.max(1, Math.min(5, value));
    const { naturalWidth, naturalHeight } = image;
    if (!naturalWidth) return;
    const width = Math.min(stage.clientWidth, stage.clientHeight * naturalWidth / naturalHeight, naturalWidth);
    image.style.width = Math.floor(width * scale) + 'px';
    stage.scrollLeft = scale === 1 ? 0 : image.offsetLeft + u * image.offsetWidth - x;
    stage.scrollTop = scale === 1 ? 0 : image.offsetTop + v * image.offsetHeight - y;
    stage.classList.toggle('zoomed', scale > 1);
    minus.disabled = scale === 1;
    plus.disabled = scale === 5;
  }

  function show(i) {
    index = (i + screens.length) % screens.length;
    const source = screens[index];
    source.loading = 'eager';
    image.alt = source.alt.replace(/^Enlarge (screenshot (of )?|screenshot\. )?/i, '');
    image.onload = () => zoom(1);
    image.src = source.src;
    count.textContent = (index + 1) + ' / ' + screens.length;
    if (image.complete) zoom(1);
  }

  for (const link of links) {
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button) return;
      const i = screens.findIndex(screen => screen.src === link.href);
      if (i < 0) return;
      event.preventDefault();
      opener = link;
      openerTop = opener.getBoundingClientRect().top;
      viewer.showModal();
      show(i);
    });
  }
  prev.onclick = () => show(index - 1);
  next.onclick = () => show(index + 1);
  minus.onclick = () => zoom(scale / 1.6);
  plus.onclick = () => zoom(scale * 1.6);
  fit.onclick = () => zoom(1);
  close.onclick = () => viewer.close();
  viewer.onclose = () => {
    opener.focus({ preventScroll: true });
    window.scrollBy(0, opener.getBoundingClientRect().top - openerTop);
  };
  viewer.onclick = event => {
    if (event.target === viewer || event.target === stage) viewer.close();
  };
  // Touch devices pan with native scrolling. Give mouse users the same gesture.
  let drag, moved;
  image.onpointerdown = event => {
    moved = false;
    if (event.pointerType !== 'mouse' || event.button || scale === 1) return;
    drag = { x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop };
    image.setPointerCapture(event.pointerId);
  };
  image.onpointermove = event => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) moved = true;
    if (moved) stage.scrollTo(drag.left - dx, drag.top - dy);
  };
  image.onlostpointercapture = () => { drag = null; };
  image.onclick = event => {
    if (moved) return;
    const rect = stage.getBoundingClientRect();
    zoom(scale > 1 ? 1 : 2.5, event.clientX - rect.left, event.clientY - rect.top);
  };
  viewer.onkeydown = event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') plus.click();
    else if (event.key === '-') minus.click();
    else if (event.key === '0') fit.click();
    else if (scale === 1 && event.key === 'ArrowLeft') prev.click();
    else if (scale === 1 && event.key === 'ArrowRight') next.click();
    else return;
    event.preventDefault();
  };
  window.addEventListener('resize', () => { if (viewer.open) zoom(1); });
}
