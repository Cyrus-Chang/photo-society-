// A single full-screen triangle renders the light pools, dust and film grain.
export function startDarkroom(wrap: HTMLElement, fallback: () => void) {
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' })
  if (!gl) return null
  const vs = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`
  const fs = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes; uniform float uTime; uniform vec2 uPtr; uniform float uPtrOn;
const vec3 BG    = vec3(0.039, 0.047, 0.059);   // --ps-bg  #0a0c0f
const vec3 CORAL = vec3(0.914, 0.537, 0.420);   // --ps-accent #e9896b
const vec3 ICE   = vec3(0.616, 0.718, 0.776);   // --ps-info  #9db7c6
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float pool(vec2 uv, vec2 c, float r){ vec2 d = uv - c; return exp(-dot(d, d) / (r * r)); }
// 一层浮尘：每格至多一粒，缓慢上浮 + 横向摆动 + 呼吸
float dust(vec2 uv, float grid, float speed, float seed){
  vec2 g = uv * grid; g.y -= uTime * speed;
  vec2 id = floor(g); vec2 f = fract(g);
  float h = hash(id + seed);
  if (h > 0.34) return 0.;
  vec2 pos = vec2(0.25 + 0.5 * hash(id + seed + 7.1), 0.25 + 0.5 * hash(id + seed + 3.7));
  pos.x += 0.12 * sin(uTime * 0.35 + h * 40.);
  float px = grid / uRes.y;                // 1 个 CSS 像素在格内的长度
  float d = length((f - pos) / px);
  float tw = 0.55 + 0.45 * sin(uTime * (0.6 + h * 1.4) + h * 60.);
  return (1. - smoothstep(0.2, 1.6, d)) * tw;
}
void main(){
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uRes.y;                 // 以高度归一，光斑不随宽屏拉伸
  float aspect = uRes.x / uRes.y;
  float t = uTime * 0.025;

  vec3 col = BG;
  // 安全灯：右上方珊瑚色光晕，极缓漂移
  vec2 c1 = vec2(aspect * (0.78 + 0.06 * sin(t * 2.1)), 0.86 + 0.05 * cos(t * 1.7));
  col += CORAL * pool(uv, c1, 0.62) * 0.105;
  // 冷色漏光：左下方
  vec2 c2 = vec2(aspect * (0.12 + 0.05 * cos(t * 1.3)), 0.10 + 0.06 * sin(t * 1.9));
  col += ICE * pool(uv, c2, 0.70) * 0.07;
  // 指针余温：跟手的很淡的暖光（移动端不启用）
  vec2 pp = vec2(uPtr.x * aspect, uPtr.y);
  col += CORAL * pool(uv, pp, 0.30) * 0.05 * uPtrOn;

  // 浮尘：两层视差
  float d = dust(uv, 9.0, 0.018, 1.0) * 0.55 + dust(uv, 16.0, 0.010, 9.0) * 0.32;
  col += mix(vec3(1.0, 0.86, 0.80), ICE, step(0.5, fract(uv.x * 3.1))) * d * 0.5;

  // 暗角
  vec2 q = frag / uRes - 0.5;
  col *= 1.0 - dot(q, q) * 0.9;
  // 胶片颗粒（每帧换种子，幅度很小）
  float n = hash(frag + fract(uTime) * 91.7) - 0.5;
  col += n * 0.022;
  gl_FragColor = vec4(col, 1.0);
}`


  const prog = gl.createProgram()
  if (!prog) return null
  for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const shader = gl.createShader(type)
    if (!shader) { gl.deleteProgram(prog); return null }
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(prog, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl.deleteProgram(prog); return null }
  gl.useProgram(prog)
  const buf = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  const uRes = gl.getUniformLocation(prog, 'uRes'), uTime = gl.getUniformLocation(prog, 'uTime')
  const uPtr = gl.getUniformLocation(prog, 'uPtr'), uPtrOn = gl.getUniformLocation(prog, 'uPtrOn')

  const fine = matchMedia('(pointer: fine)').matches
  let ptr = [0.7, 0.6], ptrTarget = [0.7, 0.6], ptrOn = 0

  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const move = (e: PointerEvent) => {
    ptrTarget = [e.clientX / innerWidth, 1 - e.clientY / innerHeight]
    ptrOn = 1
  }
  let raf = 0, last = 0, elapsed = 0
  const draw = () => {
    ptr[0] += (ptrTarget[0] - ptr[0]) * .04
    ptr[1] += (ptrTarget[1] - ptr[1]) * .04
    gl.uniform1f(uTime, elapsed / 1000)
    gl.uniform2f(uPtr, ptr[0], ptr[1])
    gl.uniform1f(uPtrOn, ptrOn)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  const loop = (now: number) => {
    if (now - last >= 1000 / 30 - .5) {
      elapsed += Math.min(now - last, 100)
      last = now
      draw()
    }
    raf = requestAnimationFrame(loop)
  }
  const sync = () => {
    cancelAnimationFrame(raf)
    if (document.hidden) return
    const scale = Math.min(devicePixelRatio || 1, 1)
    canvas.width = Math.max(1, Math.round(wrap.clientWidth * scale))
    canvas.height = Math.max(1, Math.round(wrap.clientHeight * scale))
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.uniform2f(uRes, canvas.width, canvas.height)
    last = performance.now()
    draw()
    if (!motion.matches) raf = requestAnimationFrame(loop)
  }
  const dispose = () => {
    cancelAnimationFrame(raf)
    window.removeEventListener('pointermove', move)
    window.removeEventListener('resize', sync)
    motion.removeEventListener('change', sync)
    document.removeEventListener('visibilitychange', sync)
    canvas.removeEventListener('webglcontextlost', lost)
    gl.deleteBuffer(buf)
    gl.deleteProgram(prog)
    canvas.remove()
  }
  const lost = () => { dispose(); fallback() }
  wrap.append(canvas)
  canvas.addEventListener('webglcontextlost', lost)
  if (fine) window.addEventListener('pointermove', move, { passive: true })
  window.addEventListener('resize', sync)
  motion.addEventListener('change', sync)
  document.addEventListener('visibilitychange', sync)
  sync()
  return dispose
}
