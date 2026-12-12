// SDR / HDR preview toggle. Chromium cannot show a WebGL canvas in extended range,
// so HDR mirrors #view onto a WebGPU canvas and lifts the highlights above SDR white.
const BOOST = 2.5; // peak brightness compared with SDR white (the display may clip lower)
const WGSL = `
@group(0) @binding(0) var s: sampler;
@group(0) @binding(1) var t: texture_2d<f32>;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return V(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0), uv);
}
@fragment fn fs(v: V) -> @location(0) vec4f {
  let c = textureSample(t, s, v.uv);
  let lin = select(pow((c.rgb + 0.055) / 1.055, vec3f(2.4)), c.rgb / 12.92, c.rgb <= vec3f(0.04045));
  let hi = lin * (1.0 + ${BOOST - 1} * smoothstep(0.25, 1.0, dot(lin, vec3f(0.2126, 0.7152, 0.0722))));
  let out = select(1.055 * pow(hi, vec3f(1.0 / 2.4)) - 0.055, hi * 12.92, hi <= vec3f(0.0031308));
  return vec4f(out * c.a, c.a);
}`;

export function start() {
  const view = document.getElementById('view');
  const button = document.createElement('button');
  button.type = 'button'; button.textContent = 'SDR';
  document.getElementById('zoomFit').after(button);
  let on = false, gpu, raf, last = 0, busy = false;

  async function init() {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU is not available');
    const device = await adapter.requestDevice(), canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;margin:0;pointer-events:none';
    const ctx = canvas.getContext('webgpu');
    ctx.configure({ device, format: 'rgba16float', alphaMode: 'premultiplied', toneMapping: { mode: 'extended' } });
    const module = device.createShaderModule({ code: WGSL });
    const pipe = device.createRenderPipeline({ layout: 'auto', vertex: { module }, fragment: { module, targets: [{ format: 'rgba16float' }] } });
    device.lost.then(() => { gpu = null; set(false); });
    return { device, canvas, ctx, pipe, sampler: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }) };
  }

  async function draw() {
    const { device, canvas, ctx, pipe, sampler } = gpu;
    const bmp = await createImageBitmap(view);
    if (canvas.width !== bmp.width || canvas.height !== bmp.height || !gpu.tex) {
      canvas.width = bmp.width; canvas.height = bmp.height; gpu.tex?.destroy();
      gpu.tex = device.createTexture({ size: [bmp.width, bmp.height], format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    }
    device.queue.copyExternalImageToTexture({ source: bmp }, { texture: gpu.tex }, [bmp.width, bmp.height]);
    bmp.close();
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(pipe);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: sampler }, { binding: 1, resource: gpu.tex.createView() }] }));
    pass.draw(3); pass.end();
    device.queue.submit([enc.finish()]);
  }

  function loop(time) {
    if (!on) return;
    raf = requestAnimationFrame(loop);
    const st = gpu.canvas.style; // follow zoom and pan
    st.left = `${view.offsetLeft}px`; st.top = `${view.offsetTop}px`;
    st.width = `${view.offsetWidth}px`; st.height = `${view.offsetHeight}px`;
    st.transform = getComputedStyle(view).transform;
    if (busy || time - last < 200) return; // refresh the picture 5 times a second
    busy = true; last = time;
    draw().catch(err => console.warn('HDR preview:', err)).finally(() => busy = false);
  }

  async function set(value) {
    cancelAnimationFrame(raf);
    try {
      if (value) { gpu ||= await init(); view.after(gpu.canvas); }
      else gpu?.canvas.remove();
      on = value;
    } catch (err) { on = false; button.title = err.message; console.warn(err.message); }
    button.textContent = on ? 'HDR' : 'SDR';
    if (on) { last = 0; raf = requestAnimationFrame(loop); }
    try { localStorage.setItem('truescene.hdr', on ? '1' : ''); } catch {}
  }

  const screenHDR = matchMedia('(dynamic-range: high)');
  const label = () => button.title = screenHDR.matches ? 'Toggle HDR preview' : 'This display is not in HDR mode, so HDR will look close to SDR';
  screenHDR.addEventListener('change', label); label();
  button.onclick = () => set(!on);
  window.app.hdr = (value = !on) => set(value);
  try { if (localStorage.getItem('truescene.hdr')) set(true); } catch {}
}
