// FPS counter: Settings > Monitors > FPS counter (off by default).
// Off means off: no animation-frame loop, no worker listener, no postMessage wrapper.
// Shows the screen's frame rate and how the render worker is doing: renders per second and the time of the last render.
export function start({ worker, stage = document.getElementById('stage') }) {
  const box = document.createElement('div');
  box.id = 'fpsCounter';
  box.hidden = true;
  box.setAttribute('aria-hidden', 'true');
  document.body.append(box);

  let on = false, raf = 0, timer = 0, frames = 0, renders = 0, since = 0, postedAt = 0, renderMs = 0, fps = 0, rps = 0;
  const onMessage = ({ data }) => {
    if (data?.type !== 'rendered') return;
    renders++;
    if (postedAt) { renderMs = performance.now() - postedAt; postedAt = 0; }
  };
  const tick = () => { frames++; raf = requestAnimationFrame(tick); };
  const place = () => {                      // top left corner of the photo area
    const r = (stage || document.body).getBoundingClientRect();
    box.style.left = `${Math.round(r.left + 8)}px`;
    box.style.top = `${Math.round(r.top + 8)}px`;
  };
  const resize = new ResizeObserver(place);
  const show = () => {
    const now = performance.now(), dt = (now - since) / 1000;
    fps = frames / dt; rps = renders / dt; frames = renders = 0; since = now;
    box.textContent = `${Math.round(fps)} FPS  ·  render ${Math.round(rps)}/s${renderMs ? `  ${renderMs < 10 ? renderMs.toFixed(1) : Math.round(renderMs)} ms` : ''}`;
  };
  function enable() {
    if (on) return;
    on = true; frames = renders = 0; since = performance.now(); renderMs = 0; postedAt = 0;
    worker.addEventListener('message', onMessage);
    worker.postMessage = function (message, transfer) {   // time from an edit to the finished render
      if (message?.type === 'params' && !postedAt) postedAt = performance.now();
      return Worker.prototype.postMessage.call(this, message, transfer);
    };
    box.hidden = false; place(); resize.observe(stage || document.body); window.addEventListener('resize', place);
    raf = requestAnimationFrame(tick); timer = setInterval(show, 500); show();
  }
  function disable() {
    if (!on) return;
    on = false;
    cancelAnimationFrame(raf); clearInterval(timer);
    worker.removeEventListener('message', onMessage);
    delete worker.postMessage;                            // back to the normal method
    resize.disconnect(); window.removeEventListener('resize', place);
    box.hidden = true;
  }
  window.setFpsCounter = value => (value ? enable() : disable());
  if (window.truesceneSettings?.fps) enable();
}
