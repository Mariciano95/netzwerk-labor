/* =========================================================================
   Netzwerk Labor · 3D-Bühne
   Tusche-Umrisse + Toon-Licht (Technik aus Inkworks), isometrische Kamera,
   Geräte aus Grundkörpern, Pakete mit Kapselungs-Schichten, HTML-Overlays.
   Pakete, Tafeln und Bitfolgen folgen der Schrittuhr. Ansicht und
   Übergänge laufen auch bei pausierter Wiedergabe weiter.
   ========================================================================= */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const INK = new THREE.Color('#18181b');
export const C = {
  plate: '#e4e4e7', plateHi: '#dcfce7', body: '#f4f4f5', dark: '#52525b', mid: '#a1a1aa',
  screen: '#ede9fe', cable: '#71717a', rust: '#ea580c', green: '#7fc278', violet: '#9b86d6',
  blue: '#5b9bd5', yellow: '#e8a33a', off: '#d4d4d8',
};
export const LAYER = {
  data: { c: '#f6b98a', name: 'Daten', en: 'data' },
  L4: { c: '#c3aef0', name: 'TCP-Header', en: 'ports' },
  L3: { c: '#93c0ef', name: 'IP-Header', en: 'IP addresses' },
  L2: { c: '#a6d38b', name: 'Ethernet-Header + FCS', en: 'MAC addresses' },
};
export const FLOW = { arp: '#f2c14e', bcast: '#e5534b', mcast: '#a78bdb', warn: '#e8833a', data: '#f6b98a', reply: '#7fc278', frame: '#a6d38b' };

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const ease = (x) => { x = clamp01(x); return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; };
const cubic = (x) => { x = clamp01(x); return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2; };
const lerp = (a, b, k) => a + (b - a) * k;
/* ---- Bewegungs-Kurven (Werte aus animation-principles) ----
   Erscheinen = ease-out, Verschwinden = ease-in (kürzer), Ortswechsel = ease-in-out. */
const easeOutCubic = (x) => 1 - (1 - clamp01(x)) ** 3;
const easeInQuad = (x) => clamp01(x) ** 2;
const easeInCubic = (x) => clamp01(x) ** 3;
const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const easeOutBack = (x) => { x = clamp01(x) - 1; return 1 + 2.70158 * x * x * x + 1.70158 * x * x; };
/* Reiseprofil eines Hops: weiches Trapez (sinusförmige Rampen). Anfahren 30 %, Bremsen 35 %,
   Spitzentempo nur 1,48× des Mittels (quadr. in-out: 2×) – das Auge kann dem Paket folgen,
   und es „rollt“ sichtbar in die Ankunft aus. Position und Tempo sind stetig. */
const CR_A = 0.3, CR_D = 0.35, CR_V = 1 / (1 - (CR_A + CR_D) / 2);
const cruise = (q) => {
  q = clamp01(q);
  if (q < CR_A) return CR_V * (q / 2 - CR_A / (2 * Math.PI) * Math.sin(Math.PI * q / CR_A));
  if (q > 1 - CR_D) { const r = 1 - q; return 1 - CR_V * (r / 2 - CR_D / (2 * Math.PI) * Math.sin(Math.PI * r / CR_D)); }
  return CR_V * (CR_A / 2 + q - CR_A);
};
/* relatives Tempo 0…1 (für Streckung im Flug) */
const cruiseVel = (q) => (q <= 0 || q >= 1 ? 0 : q < CR_A ? (1 - Math.cos(Math.PI * q / CR_A)) / 2 : q > 1 - CR_D ? (1 - Math.cos(Math.PI * (1 - q) / CR_D)) / 2 : 1);
const angDelta = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const EXIT_MS = 200;
const ANTIC = 0.13;          // s Anlauf (Ducken) vor jedem Hop
const STAGGER = 0.06;        // s Versatz je Kopie beim Auffächern (Broadcast/Fluten)
const STAGGER_MAX = 0.18;
const TRAIL_N = 22, TRAIL_DT = 0.012; // Tusche-Spur: 22 Tupfen über 0,26 s
const BURST_N = 12, BURST_LIFE = 0.6;
const INK_MAX = 640;         // Tupfen-Puffer für alle Spuren + Splitter (ein Draw-Call, keine Allokation pro Frame)
const DIM_STATES = new Set(['down', 'errdis', 'dim']);
/* Splitter-Richtungen fürs Zerplatzen: deterministisch (gleiches Bild bei jeder Wiederholung) */
const BURST = new Float32Array(BURST_N * 3);
for (let j = 0; j < BURST_N; j++) {
  const r1 = (Math.sin(j * 12.9898) * 43758.5453) % 1, r2 = (Math.sin(j * 78.233) * 12345.678) % 1;
  const a = (j / BURST_N) * Math.PI * 2 + Math.abs(r1) * 0.5, sp = 1.5 + Math.abs(r2) * 0.9;
  BURST[j * 3] = Math.cos(a) * sp; BURST[j * 3 + 1] = 1.3 + Math.abs(r1) * 1.1; BURST[j * 3 + 2] = Math.sin(a) * sp;
}
const COL_RUST = new THREE.Color(C.rust);
const COL_DROP = new THREE.Color('#e5534b');
const COL_HOT = new THREE.Color('#f6b98a');
const COL_BIT_ON = new THREE.Color('#a6d38b');
const COL_OFF = new THREE.Color(C.off);

export class Stage {
  constructor(host) {
    this.host = host;
    this.canvas = document.createElement('canvas');
    this.ov = document.createElement('div');
    this.ov.className = 'ov';
    this.dock = document.createElement('div');
    this.dock.className = 'dock';
    this.ov.append(this.dock);
    host.append(this.canvas, this.ov);

    const r = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    const maxDpr = navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4 ? 1 : 1.5;
    r.setPixelRatio(Math.min(devicePixelRatio || 1, maxDpr));
    r.setClearColor(0, 0);
    r.outputColorSpace = THREE.SRGBColorSpace;
    this._contextLost = false;
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this._contextLost = true;
      this._stopLoop();
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this._contextLost = false;
      this.ramp.needsUpdate = true;
      this.shadowTex.needsUpdate = true;
      if (this.def) {
        const s = this.s;
        this.load(this.def);
        if (s) this.step(s);
      }
      if (this._active) this._startLoop();
    });

    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
    this.controls = new OrbitControls(this.camera, this.canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, enablePan: false, minZoom: 0.6, maxZoom: 1.45, minPolarAngle: 0.3, maxPolarAngle: 1.15 });
    // OrbitControls setzt inline touch-action:none; auf Touch/<=1000px erlauben wir standardmäßig vertikales Scrollen
    this._touchOrbit = false;
    this._touchMq = matchMedia('(hover: none), (pointer: coarse), (max-width: 1000px)');
    this._narrowMq = matchMedia('(max-width: 720px)');
    this._ctrlH = 0;
    this.dockTop = 0;
    this._syncTouch = () => {
      this.canvas.style.touchAction = this._touchMq.matches && !this._touchOrbit ? 'pan-y' : 'none';
    };
    this._syncTouch();
    this._touchMq.addEventListener('change', this._syncTouch);
    this._initOrbitButton();
    this.canvas.addEventListener('wheel', (e) => {
      if (this._touchMq.matches && !this._touchOrbit && !e.ctrlKey && !e.metaKey) e.stopImmediatePropagation();
    }, { capture: true, passive: true });
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.controls.enableDamping = !this.motion.matches;
    this._onMotion = () => {
      this.controls.enableDamping = !this.motion.matches;
      if (this.motion.matches && this.s) this.showRestFrame();
    };
    this.motion.addEventListener('change', this._onMotion);
    this.dir = new THREE.Vector3(1, 1.05, 1.15).normalize();
    this.target = new THREE.Vector3();
    this.wantTarget = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._col = new THREE.Color();
    this._mEl = this.host.parentElement?.querySelector('.metrics') || null;
    this._mTop = 0;
    this._mHeight = 0;

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9aa2, 1.25));
    const sun = new THREE.DirectionalLight(0xffffff, 2.3);
    sun.position.set(-4, 9, 6);
    this.scene.add(sun);

    const ramp = new THREE.DataTexture(new Uint8Array([118, 118, 118, 255, 196, 196, 196, 255, 255, 255, 255, 255]), 3, 1);
    ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
    ramp.needsUpdate = true;
    this.ramp = ramp;
    this.lineMat = new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.9 });
    this.ghostLine = new THREE.LineDashedMaterial({ color: INK, transparent: true, opacity: 0.5, dashSize: 0.06, gapSize: 0.05 });
    this.outlineMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: INK.clone() }, uPx: { value: 0.02 }, uAlpha: { value: 1 } },
      vertexShader: `uniform float uPx; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vec3 n = normalize(normalMatrix*normal); mv.xyz += n*uPx; gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform vec3 uColor; uniform float uAlpha; void main(){ gl_FragColor = vec4(uColor,uAlpha); }`,
      side: THREE.BackSide,
    });

    this.ground();
    const sc = document.createElement('canvas'); sc.width = sc.height = 128;
    const sx = sc.getContext('2d'), gr = sx.createRadialGradient(64, 64, 8, 64, 64, 64);
    gr.addColorStop(0, 'rgba(24,24,27,.22)'); gr.addColorStop(0.55, 'rgba(24,24,27,.08)'); gr.addColorStop(1, 'rgba(24,24,27,0)');
    sx.fillStyle = gr; sx.fillRect(0, 0, 128, 128);
    this.shadowTex = new THREE.CanvasTexture(sc);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.ink = this.inkLayer();
    this.ink.material.uniforms.uPR.value = this.renderer.getPixelRatio();
    this.scene.add(this.ink);
    this.inkRetired = [];
    this._hs = { i: 0, u: 0, q: 0, w: 0, flying: false };
    this._inkPt = new THREE.Vector3();
    this.devList = [];
    this.maxHop = 4;

    this.t = 0; this._paused = false; this._flowRemain = 0; this.cycle = Infinity;
    this.tags = []; this.retiring = [];
    this.clock = new THREE.Clock();
    this.ray = new THREE.Raycaster();
    this.hoverMeshes = [];
    this.controls.addEventListener('start', () => {
      if (this.cameraTween) this.cameraTween.pose = null;
      this.canvas.classList.add('orbiting');
      this.setHover(null);
    });
    this.controls.addEventListener('end', () => {
      this.canvas.classList.remove('orbiting');
      // Zoomed back out: undo the panning, so the scene is centred again
      if (this.def?.type === 'net' && this.camera.zoom <= 1.02 && !this.cameraTween?.pose) {
        const back = this.wantTarget.clone().sub(this.controls.target);
        if (back.length() > 0.05) { this.controls.target.add(back); this.camera.position.add(back); }
      }
      // After a rotation, frame the devices for the new viewing direction (the auto-framing
      // measured them along the old one, so devices could end up outside the stage)
      if (this.def?.type !== 'net' || !this.dir) return;
      const now = this.camera.position.clone().sub(this.controls.target).normalize();
      if (now.angleTo(this.dir) > 0.05) {
        this.dir.copy(now);
        this.fit(false);
      }
    });
    // Zoomed in, the outer devices leave the frame: allow panning only then
    this.controls.addEventListener('change', () => {
      const pan = this.camera.zoom > 1.02;
      if (this.controls.enablePan !== pan) this.controls.enablePan = pan;
    });

    let down = null;
    this._abort = new AbortController();
    const { signal } = this._abort;
    // Touch-Scroll über der Bühne schützen: OrbitControls erst bei aktivem .orbit zulassen
    this.host.addEventListener('pointerdown', (e) => {
      if (e.target === this.canvas && e.pointerType === 'touch' && !this._touchOrbit) {
        if (e.isPrimary) down = [e.clientX, e.clientY];
        e.stopImmediatePropagation();
      }
    }, { capture: true, signal });
    this.canvas.addEventListener('pointerdown', (e) => { if (e.isPrimary) down = [e.clientX, e.clientY]; else down = null; });
    this.host.addEventListener('pointerup', (e) => {
      if (e.target === this.canvas && down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) <= 5) this.pick(e);
      down = null;
    }, { signal });
    this.host.addEventListener('pointercancel', () => { down = null; }, { signal });
    this.canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      const dev = this.hit(e, this.hoverMeshes)?.object.userData.device;
      this.setHover(dev);
      this.canvas.style.cursor = (this.extra?.interactive && this.hit(e)) || (dev && this.onDevice) ? 'pointer' : 'grab';
    });
    this.canvas.addEventListener('pointerleave', () => this.setHover(null));

    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(host);
    if (this._mEl) {
      this._mro = new ResizeObserver(() => {
        const prev = this._mHeight;
        this.measureDock();
        if (this._mHeight !== prev && this.def?.type === 'net' && this.w && this.h && this.s) this.fit(!this.cameraTween);
      });
      this._mro.observe(this._mEl);
    }
    document.fonts?.ready?.then(() => {
      for (const tg of this.tags) tg.sz = null;
      if (this.w && this.h) this.measureDock();
    });
    this.resize();
    this._raf = 0;
    this._active = true;
    this._tick = () => {
      this._raf = 0;
      if (!this._active || document.hidden || this._contextLost) return;
      this.frame();
      this._raf = requestAnimationFrame(this._tick);
    };
    this._onVis = () => { if (document.hidden) this._stopLoop(); else if (this._active) this._startLoop(); };
    document.addEventListener('visibilitychange', this._onVis);
    this._startLoop();
  }

  _initOrbitButton() {
    const wrap = this.host.parentElement;
    if (!wrap) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn sm orbit-btn';
    btn.setAttribute('aria-pressed', 'false');
    btn.textContent = '3D drehen';
    btn.onclick = () => this.setTouchOrbit(!this._touchOrbit);
    const bar = wrap.querySelector('.ctrls, .pe-ctrl');
    if (bar) bar.prepend(btn);
    else wrap.append(btn);
    this._orbitBtn = btn;
  }
  setTouchOrbit(on) {
    this._touchOrbit = !!on;
    this.host.parentElement?.classList.toggle('orbit', this._touchOrbit);
    if (this._orbitBtn) {
      this._orbitBtn.textContent = this._touchOrbit ? 'Fertig' : '3D drehen';
      this._orbitBtn.setAttribute('aria-pressed', String(this._touchOrbit));
    }
    this._syncTouch();
  }
  get active() { return this._active; }
  set active(v) {
    this._active = !!v;
    if (this._active && !document.hidden) { this.resize(); this._startLoop(); }
    else { this._stopLoop(); if (!this._active && this._touchOrbit) this.setTouchOrbit(false); }
  }
  get paused() { return this._paused; }
  set paused(v) {
    const next = !!v;
    if (next === this._paused) return;
    const now = performance.now();
    if (next) {
      this._flowRemain = Math.max(0, (this.flowStart || 0) - now);
    } else if (this._flowRemain > 0) {
      this.flowStart = now + this._flowRemain;
      this._flowRemain = 0;
    }
    this._paused = next;
  }
  get flowWaitMs() {
    if (this._paused) return Math.max(0, this._flowRemain || 0);
    return Math.max(0, (this.flowStart || 0) - performance.now());
  }
  _startLoop() {
    if (!this._raf && !this._contextLost && !document.hidden && this._active) {
      this.clock.getDelta();
      this._raf = requestAnimationFrame(this._tick);
    }
  }
  _stopLoop() {
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
  }
  dispose() {
    this._abort?.abort();
    this._stopLoop();
    this._ro?.disconnect();
    this._mro?.disconnect();
    document.removeEventListener('visibilitychange', this._onVis);
    this._touchMq?.removeEventListener('change', this._syncTouch);
    this.motion?.removeEventListener('change', this._onMotion);
    this._orbitBtn?.remove();
    this.controls.dispose();
    this.disposeObj(this.scene);
    this.ramp.dispose();
    this.shadowTex.dispose();
    this.lineMat.dispose();
    this.ghostLine.dispose();
    this.outlineMat.dispose();
    this.renderer.dispose();
  }

  /* ---------------- Materialien & Teile ---------------- */
  toon(hex, extra = {}) {
    return new THREE.MeshToonMaterial({ color: hex, gradientMap: this.ramp, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, ...extra });
  }
  part(geo, mat, { edges = 28, outline = true } = {}) {
    const g = new THREE.Group();
    const m = new THREE.Mesh(geo, mat);
    g.add(m);
    if (edges) g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, edges), this.lineMat));
    if (outline) g.add(new THREE.Mesh(geo, this.outlineMat));
    g.userData.mesh = m;
    return g;
  }
  ghost(geo, color = '#71717a') {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.06, depthWrite: false })));
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 28), this.ghostLine);
    l.computeLineDistances();
    g.add(l);
    return g;
  }
  /* Tusche-Tupfen: EIN Points-Objekt für alle Paket-Spuren und Splitter. Runde Tupfen mit
     dunklerem Rand (Tusche auf Papier), Größe/Deckkraft pro Tupfen. Puffer fest, kein Pool-Churn. */
  inkLayer() {
    const g = new THREE.BufferGeometry();
    const attr = (n, k) => new THREE.BufferAttribute(new Float32Array(n * k), k).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', attr(INK_MAX, 3));
    g.setAttribute('aColor', attr(INK_MAX, 3));
    g.setAttribute('aSize', attr(INK_MAX, 1));
    g.setAttribute('aAlpha', attr(INK_MAX, 1));
    g.setDrawRange(0, 0);
    const m = new THREE.ShaderMaterial({
      uniforms: { uPR: { value: 1 } },
      vertexShader: `attribute vec3 aColor; attribute float aSize; attribute float aAlpha; uniform float uPR; varying vec3 vC; varying float vA;
        void main(){ vC = aColor; vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * uPR; }`,
      fragmentShader: `varying vec3 vC; varying float vA;
        void main(){ vec2 p = gl_PointCoord * 2.0 - 1.0; float r = dot(p, p); if (r > 1.0) discard;
          float a = vA * smoothstep(1.0, 0.72, r); vec3 c = mix(vC, vC * 0.62, smoothstep(0.5, 0.95, r));
          gl_FragColor = vec4(c, a);
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false,
    });
    const p = new THREE.Points(g, m);
    p.frustumCulled = false;
    p.renderOrder = 6;
    p.visible = false;
    return p;
  }
  inkDot(n, x, y, z, col, size, alpha) {
    if (n >= INK_MAX || alpha <= 0.01) return n;
    const a = this.ink.geometry.attributes;
    a.position.array[n * 3] = x; a.position.array[n * 3 + 1] = y; a.position.array[n * 3 + 2] = z;
    a.aColor.array[n * 3] = col.r; a.aColor.array[n * 3 + 1] = col.g; a.aColor.array[n * 3 + 2] = col.b;
    a.aSize.array[n] = size; a.aAlpha.array[n] = alpha;
    return n + 1;
  }
  /* Spur hinter dem Paket: frühere Positionen derselben Flugbahn, nur solange es fliegt (ruht es, holt die Spur es ein).
     `cap` begrenzt die Tupfenzahl pro Spur (weniger bei vielen gleichzeitigen Paketen). */
  inkTrail(f, lt, mul, n, cap = TRAIL_N) {
    // Keine harte Obergrenze für lt: ruhende Stützstellen fallen unten durch die `flying`-Prüfung,
    // die Spur läuft also von hinten leer statt abgeschnitten zu werden.
    if (!(lt > 0) || cap < 1) return n;
    const P = this._inkPt, dt = TRAIL_DT * (TRAIL_N / cap);
    for (let j = 1; j <= cap; j++) {
      const tt = lt - j * dt;
      if (tt < 0) break;
      if (!this.packetPosition(f, tt, P).flying) continue;
      const k = j / cap;
      n = this.inkDot(n, P.x, P.y - 0.04, P.z, f.col, 2.5 + 7.5 * (1 - k), mul * 0.72 * (1 - k) ** 1.6);
    }
    return n;
  }
  /* Tupfenpuffer für diesen Frame abschließen: nur die benutzten Einträge zeichnen */
  inkCommit(n) {
    const a = this.ink.geometry.attributes;
    this.ink.visible = n > 0;
    this.ink.geometry.setDrawRange(0, n);
    if (!n) return;
    for (const at of [a.position, a.aColor, a.aSize, a.aAlpha]) {
      at.clearUpdateRanges();
      at.addUpdateRange(0, n * at.itemSize);
      at.needsUpdate = true;
    }
  }
  /* Zerplatzen eines verworfenen Pakets: Splitter fliegen ballistisch (Schwerkraft), Tusche verblasst */
  inkBurst(f, age, mul, n) {
    if (age < 0 || age > BURST_LIFE) return n;
    const k = age / BURST_LIFE, o = f.dropAt, fade = mul * 0.95 * (1 - k) ** 1.5;
    for (let j = 0; j < BURST_N; j++) {
      const y = Math.max(0.06, o.y + BURST[j * 3 + 1] * age - 4.9 * age * age);
      n = this.inkDot(n, o.x + BURST[j * 3] * age, y, o.z + BURST[j * 3 + 2] * age, j % 3 === 0 ? INK : j % 3 === 1 ? COL_DROP : f.col, (j % 2 ? 7 : 10) * (1 - 0.55 * k), fade);
    }
    return n;
  }
  /* Kabel-Material mit „Welle“: helle Front läuft mit dem Paket am Kabel entlang, weicher Nachlauf dahinter.
     Die Lage entlang des Kabels wird im Fragment aus der Objektposition berechnet (Projektion auf A→B),
     nicht aus uv und nicht pro Vertex – so bleibt die Welle auch bei grobem Rohr (8 Segmente) weich.
     uWave = (Kopfposition 0…1, Stärke, Richtung ±1). Ein Shader-Programm für alle Kabel. */
  waveToon(hex, link, A, B) {
    const mat = this.toon(hex, { transparent: true });
    link.uWave = { value: new THREE.Vector3(0, 0, 1) };
    link.uWaveCol = { value: new THREE.Color(C.rust) };
    link.uWA = { value: new THREE.Vector3(A.x, 0.07, A.z) };
    link.uWAB = { value: new THREE.Vector3(B.x - A.x, 0, B.z - A.z) };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uWave = link.uWave;
      sh.uniforms.uWaveCol = link.uWaveCol;
      sh.uniforms.uWA = link.uWA;
      sh.uniforms.uWAB = link.uWAB;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; uniform vec3 uWave; uniform vec3 uWaveCol; uniform vec3 uWA; uniform vec3 uWAB;')
        .replace('#include <color_fragment>', `#include <color_fragment>
        if (uWave.y > 0.004) {
          float al = dot(vWPos - uWA, uWAB) / max(dot(uWAB, uWAB), 1e-5);
          float d = (al - uWave.x) * uWave.z;
          float g = d > 0.0 ? 1.0 - smoothstep(0.0, 0.05, d) : 1.0 - smoothstep(0.0, 0.40, -d);
          diffuseColor.rgb = mix(diffuseColor.rgb, uWaveCol, clamp(g * g * uWave.y, 0.0, 1.0));
        }`);
    };
    mat.customProgramCacheKey = () => 'link-wave';
    return mat;
  }
  rounded(w, d, h, r = 0.22) {
    const s = new THREE.Shape();
    const x = -w / 2, y = -d / 2;
    s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
    s.lineTo(x + w, y + d - r); s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
    s.lineTo(x + r, y + d); s.quadraticCurveTo(x, y + d, x, y + d - r);
    s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
    const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 2, curveSegments: 6 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, 0.04, 0);
    return g;
  }
  arrow(len = 0.45, w = 0.09) {
    const s = new THREE.Shape();
    s.moveTo(-len / 2, -w / 2); s.lineTo(len / 2 - w * 1.4, -w / 2); s.lineTo(len / 2 - w * 1.4, -w * 1.3);
    s.lineTo(len / 2, 0); s.lineTo(len / 2 - w * 1.4, w * 1.3); s.lineTo(len / 2 - w * 1.4, w / 2); s.lineTo(-len / 2, w / 2);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.025, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: C.dark }));
  }

  ground() {
    const pts = [], cols = [];
    const N = 20, R = 22;
    const addSeg = (x1, z1, x2, z2) => {
      const d1 = Math.hypot(x1, z1), d2 = Math.hypot(x2, z2);
      if (d1 >= R && d2 >= R) return;
      pts.push(x1, 0, z1, x2, 0, z2);
      const a1 = Math.max(0, Math.min(1, (R - d1) / 12)) * 0.6;
      const a2 = Math.max(0, Math.min(1, (R - d2) / 12)) * 0.6;
      cols.push(0.78, 0.78, 0.80, a1, 0.78, 0.78, 0.80, a2);
    };
    for (let i = -N; i <= N; i++) for (let j = -N; j < N; j++) {
      addSeg(i, j, i, j + 1);
      addSeg(j, i, j + 1, i);
    }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)).setAttribute('color', new THREE.Float32BufferAttribute(cols, 4));
    const grid = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
    grid.position.y = -0.01;
    this.scene.add(grid);
  }

  disposeObj(o) {
    const materials = new Set(), geometries = new Set();
    o.traverse((c) => {
      if (c.geometry) geometries.add(c.geometry);
      if (c.material) for (const m of [c.material].flat()) materials.add(m);
    });
    for (const shared of [this.lineMat, this.ghostLine, this.outlineMat]) materials.delete(shared);
    for (const m of materials) m.dispose();
    for (const g of geometries) g.dispose();
  }

  fadeObject(group, alpha) {
    if (group.userData.alpha === alpha) return;
    if (!group.userData.fadeMaterials && alpha < 1) {
      const shared = new Map(), materials = new Set();
      group.traverse((o) => {
        const original = o.material;
        if (!original) return;
        if (original === this.lineMat || original === this.outlineMat) {
          if (!shared.has(original)) {
            const copy = original.clone();
            if (copy.uniforms) copy.uniforms.uPx = original.uniforms.uPx;
            shared.set(original, copy);
          }
          o.material = shared.get(original);
        }
        materials.add(o.material);
      });
      group.userData.fadeMaterials = Array.from(materials, (m) => ({ m, opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite }));
    }
    for (const { m, opacity, transparent, depthWrite } of group.userData.fadeMaterials || []) {
      m.transparent = transparent || alpha < 1;
      m.depthWrite = depthWrite && alpha === 1;
      m.opacity = opacity * alpha;
      if (m.uniforms?.uAlpha) m.uniforms.uAlpha.value = alpha;
    }
    group.userData.alpha = alpha;
  }

  retireObject(group, now, fade) {
    if (fade && group.visible) this.retiring.push({ group, now, s0: group.scale.clone() });
    else { this.root.remove(group); this.disposeObj(group); }
  }

  clearRetiring(now = Infinity) {
    this.retiring = this.retiring.filter((entry) => {
      // Abgang: ease-in (erst zögerlich, dann schnell weg) und leicht schrumpfend, kürzer als das Erscheinen
      const alpha = this.motion.matches ? 0 : 1 - easeInQuad((now - entry.now) / EXIT_MS);
      if (alpha > 0) {
        this.fadeObject(entry.group, alpha);
        if (entry.s0) entry.group.scale.copy(entry.s0).multiplyScalar(0.8 + 0.2 * alpha);
        return true;
      }
      this.retireObject(entry.group);
      return false;
    });
  }

  /* ---------------- Overlays ---------------- */
  tag(html, cls, pos, dx = 0, dy = 0) {
    const el = document.createElement('div');
    el.className = 'tag ' + (cls || '');
    el.innerHTML = html;
    (/\bfixed\b/.test(cls || '') ? this.dock : this.ov).append(el);
    const t = { el, pos, dx, dy };
    this.tags.push(t);
    return t;
  }
  clearTags(filter) {
    this.tags = this.tags.filter((t) => { if (!filter || filter(t)) { t.el.remove(); return false; } return true; });
  }
  retireTag(tag) {
    if (!tag.el.classList.contains('shown') || (tag.fixed && this._narrowMq.matches)) return;
    const rect = tag.el.getBoundingClientRect(), stage = this.ov.getBoundingClientRect();
    const copy = tag.el.cloneNode(true);
    copy.classList.add('leaving');
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    Object.assign(copy.style, { left: `${rect.left - stage.left}px`, top: `${rect.top - stage.top}px`, width: `${rect.width}px`, margin: '0', transform: 'none' });
    if (copy.classList.contains('term')) {
      const lines = tag.el.querySelectorAll('.tb div, .cur');
      copy.querySelectorAll('.tb div, .cur').forEach((el, i) => {
        el.style.animation = 'none';
        el.style.opacity = getComputedStyle(lines[i]).opacity;
      });
    }
    this.ov.append(copy);
    setTimeout(() => copy.remove(), EXIT_MS);
  }

  /* ---------------- Kamera ---------------- */
  measureMetrics() {
    const m = this._mEl || (this._mEl = this.host.parentElement?.querySelector('.metrics') || null);
    this._mTop = m ? m.offsetTop : 0;
    this._mHeight = m ? m.offsetHeight : 0;
  }
  overlayControlHeight() {
    const c = this.host.parentElement?.querySelector('.pe-ctrl, .ctrls');
    if (!c || !c.offsetParent || !this.h) return 0;
    const pos = getComputedStyle(c).position;
    if (pos !== 'absolute' && pos !== 'fixed') return 0;
    return Math.max(0, this.h - c.offsetTop + 8);
  }
  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h || (w === this.w && h === this.h)) return;
    // Handy gedreht oder Fenster stark verändert: Winkel neu wählen, außer jemand hat selbst gedreht
    if (this.w && this.autoNet && this.homeDir && this.dir.angleTo(this.homeDir) < 1e-3 && Math.abs(Math.log((w / h) / (this.w / this.h))) > 0.25) {
      this.dir.set(0.38, 1.1, 1.3).normalize();
      this.autoDir = true;
    }
    this.renderer.setSize(w, h, false);
    this.w = w; this.h = h;
    // Breakpoints change label font size and padding: measure every label again
    for (const tg of this.tags) tg.sz = null;
    this.measureDock();
    this.fit(true);
    // Bühne war beim Laden unsichtbar (0 px): Kamera jetzt erstmals ausrichten
    if (this.s && !this.camPlaced) this.resetCamera(true);
  }
  fit(instant) {
    if (!this.h) return;
    this.measureMetrics();
    if (this.autoDir && this.w) { this.autoDir = false; this.dir = this.bestDir(this.dir); this.homeDir = this.dir.clone(); this.camPlaced = false; }
    const v = this.view || { w: 12, h: 7 };
    const center = new THREE.Vector3(...(v.target || [0, 0, 0]));
    const aspect = this.w / this.h;
    let fh = Math.max(v.h, v.w / aspect);
    if (this.def?.type === 'net' && this.dev && this.h) {
      // Auto-Kadrierung: Hülle aller Geräte in Kamera-Koordinaten, Ränder für Overlays freihalten
      const f = this.dir.clone().negate(), up = new THREE.Vector3(0, 1, 0);
      const r = new THREE.Vector3().crossVectors(f, up).normalize(), u = new THREE.Vector3().crossVectors(r, f).normalize();
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      const P = this._v, ex = this.devK + 0.2, ez = this.devK * 0.85 + 0.2;
      for (const d of Object.values(this.dev).filter((d) => d.visible !== false)) {
        const { x, z } = d.g.position;
        for (const [dx, dy, dz] of [[-ex, 0, -ez], [ex, 0, ez], [-ex, 0, ez], [ex, 0, -ez], [0, d.top + 0.5 + (v.headroom || 0), 0]]) {
          P.set(x + dx, dy, z + dz);
          const px = P.dot(r), py = P.dot(u);
          x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
        }
      }
      const narrow = this._narrowMq.matches;
      const mh = this._mHeight;
      this.placeDock(narrow);
      // Explorer: flache Bühne mit schmaler Steuerleiste, daher weniger Rand; Platz für das unterste Geräte-Label bleibt
      const pe = !!this.host.closest('.pe');
      const pt = pe ? (mh ? this._mTop + mh + 14 : 70) : Math.max(70, (mh ? mh + 10 : 60) + 40);
      // Unten: nur überlagerte Steuerleiste innerhalb von .stagewrap reservieren (in Lektionen liegt .ctrls außerhalb)
      const ch = this._ctrlH = this.overlayControlHeight();
      const pb = (ch ? Math.max(pe ? 96 : 108, ch + 44) : 48) + (narrow ? (this.dockH || 0) : 0), pl = narrow ? 8 : 24, pr = (narrow ? 8 : 24) + (narrow ? 0 : (this.dockW || 0));
      const ew = x1 - x0, eh = y1 - y0;
      if (Number.isFinite(x0)) {
        fh = Math.max(eh / Math.max(0.3, 1 - (pt + pb) / this.h), ew / Math.max(0.3, aspect - (pl + pr) / this.h)) * 1.02;
        const sc = fh / this.h;
        center.copy(r).multiplyScalar((x0 + x1) / 2).addScaledVector(u, (y0 + y1) / 2);
        center.addScaledVector(r, -((pl - pr) / 2) * sc).addScaledVector(u, -((pb - pt) / 2) * sc);
      }
    }
    this.wantTarget.copy(center);
    this.fhWant = fh;
    if (instant || !this.fh || this.motion.matches) {
      this.cameraTween = null;
      this.applyCameraFrame(center, fh);
    } else if (this.target.distanceToSquared(center) > 1e-6 || Math.abs(this.fh - fh) > 1e-3) {
      this.beginCameraTween(820);
    } else {
      this.cameraTween = null;
      this.applyCameraFrame(center, fh);
    }
  }
  /* Blickrichtung um die Hochachse drehen (Explorer max. ±55°, Lektionen ±40°), bis die Geräte die Bühne am besten füllen.
     Höhe der Kamera bleibt gleich, damit der Look derselbe ist. */
  bestDir(dir0) {
    const pe = !!this.host.closest('.pe');
    // Lektionen: alle Geräte zählen, auch später eingeblendete, damit der Winkel in jedem Schritt gleich bleibt
    const devs = Object.values(this.dev || {}).filter((d) => !pe || d.visible !== false);
    if (devs.length < 2 || !this.w || !this.h) return dir0;
    const up = new THREE.Vector3(0, 1, 0), aspect = pe ? this.w / Math.max(1, this.h - 170) : this.freeAspect();
    const span = pe ? 11 : 8;
    const el = Math.atan2(dir0.y, Math.hypot(dir0.x, dir0.z)), az0 = Math.atan2(dir0.x, dir0.z);
    let best = dir0, bestScore = Infinity, score0 = Infinity;
    const ex = this.devK + 0.2, ez = this.devK * 0.85 + 0.2;
    const freeW = this.w - (this._narrowMq.matches ? 16 : 48);
    for (let k = -span; k <= span; k++) {
      const az = az0 + k * (5 * Math.PI / 180);
      const d = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
      const f = d.clone().negate(), r = new THREE.Vector3().crossVectors(f, up).normalize(), u = new THREE.Vector3().crossVectors(r, f).normalize();
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      const P = new THREE.Vector3();
      for (const dv of devs) {
        const { x, z } = dv.g.position;
        for (const [dx, dy, dz] of [[-ex, 0, -ez], [ex, 0, ez], [-ex, 0, ez], [ex, 0, -ez], [0, dv.top + 0.5, 0]]) {
          P.set(x + dx, dy, z + dz);
          const px = P.dot(r), py = P.dot(u);
          x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
        }
      }
      // Geräte, die sich in dieser Ansicht überdecken (inkl. Label-Zone darunter), kosten extra
      let clash = 0;
      const C2 = devs.map((dv) => { P.set(dv.g.position.x, 0, dv.g.position.z); return [P.dot(r), P.dot(u)]; });
      for (let i = 0; i < C2.length; i++) for (let j = i + 1; j < C2.length; j++) {
        if (Math.abs(C2[i][0] - C2[j][0]) < 3.2 && Math.abs(C2[i][1] - C2[j][1]) < 2.6) clash++;
      }
      // Lektionen: Namensschilder in echter Pixelgröße gegeneinander und gegen fremde Geräte prüfen
      if (!pe) {
        const px = freeW / Math.max((y1 - y0) * aspect, x1 - x0), K = this.devK;
        const B = devs.map((dv, i) => {
          const sz = dv.name?.sz || [dv.name?.el.offsetWidth || 100, dv.name?.el.offsetHeight || 34];
          const X = C2[i][0] * px, Y = -C2[i][1] * px;
          return { X, Y, w: sz[0] / 2, h: sz[1], t: Y + 0.75 * K * px + 6 };
        });
        for (let i = 0; i < B.length; i++) for (let j = 0; j < B.length; j++) {
          if (i === j) continue;
          const a = B[i], b = B[j], dx = Math.abs(a.X - b.X);
          if (i < j && dx < a.w + b.w && Math.abs((a.t + a.h / 2) - (b.t + b.h / 2)) < (a.h + b.h) / 2) clash += 0.5;
          if (dx < a.w + K * px && a.t < b.Y + 0.7 * K * px && a.t + a.h > b.Y - 0.9 * K * px) clash += 0.25;
        }
      }
      // benötigte Bildhöhe (kleiner = größere Geräte) + Strafen für Überdeckung und Abweichung vom Standardwinkel
      const score = Math.max(y1 - y0, (x1 - x0) / aspect) * (1 + 0.6 * clash) * (1 + 0.004 * Math.abs(k) * 5);
      if (k === 0) score0 = score;
      if (score < bestScore) { bestScore = score; best = d; }
    }
    // Nur drehen, wenn es sich lohnt: sonst bleibt der gewohnte Blickwinkel
    if (!pe && bestScore > score0 * 0.94) return dir0;
    return best.normalize();
  }
  /* Geräte größer zeichnen, wenn zwischen den nächsten Nachbarn genug Platz ist (höchstens 1,4-fach) */
  deviceScale(def) {
    let min = Infinity;
    const D = def.devices || [];
    for (let i = 0; i < D.length; i++) for (let j = i + 1; j < D.length; j++) {
      const dist = Math.hypot(D[i].pos[0] - D[j].pos[0], D[i].pos[1] - D[j].pos[1]);
      if (dist > 1.5) min = Math.min(min, dist); // fast gleiche Stelle: nie zugleich sichtbar
    }
    return Math.min(1.4, Math.max(1, min / 3));
  }
  /* Seitenverhältnis der Fläche, die Kopfwerte, Tabellen und Terminal im Mittel dieser Lektion frei lassen */
  freeAspect() {
    const narrow = this._narrowMq.matches;
    const h = this.h - (this._mHeight || 60) - 98 - (narrow && this.dockHint ? this.h * 0.2 : 0);
    return (this.w - (narrow ? 16 : 48)) / Math.max(120, h);
  }
  applyProj() {
    const aspect = this.w / this.h, fh = this.fh, c = this.camera;
    c.left = -fh * aspect / 2; c.right = fh * aspect / 2; c.top = fh / 2; c.bottom = -fh / 2;
    c.updateProjectionMatrix();
  }
  applyCameraFrame(center, height) {
    this.camera.position.sub(this.controls.target).add(center);
    this.controls.target.copy(center);
    this.target.copy(center);
    this.fh = height;
    this.applyProj();
  }
  beginCameraTween(duration, pose = null) {
    this.cameraTween = { start: performance.now(), duration, from: this.target.clone(), height: this.fh, pose };
  }
  clearOrbitDamping() {
    if (!this.controls.enableDamping) return;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
  }
  resetCamera(instant = false) {
    // Back to the lesson's own viewing direction (a rotation may have re-framed along another one)
    if (this.homeDir && this.dir && this.homeDir.angleTo(this.dir) > 1e-3) {
      this.dir.copy(this.homeDir);
      this.fit(true);
    }
    if (!this.fhWant) return;
    if (instant || this.motion.matches) {
      this.cameraTween = null;
      this.clearOrbitDamping();
      this.applyCameraFrame(this.wantTarget, this.fhWant);
      this.camera.position.copy(this.target).addScaledVector(this.dir, 40);
      this.camera.zoom = 1;
      this.camera.lookAt(this.target);
      this.applyProj();
      this.camPlaced = true;
      return;
    }
    const rotation = new THREE.Matrix4().lookAt(this.dir, new THREE.Vector3(), this.camera.up);
    this.beginCameraTween(360, {
      from: this.camera.quaternion.clone(), to: new THREE.Quaternion().setFromRotationMatrix(rotation), zoom: this.camera.zoom,
    });
  }
  updateCamera(now) {
    const tween = this.cameraTween;
    if (tween) {
      const progress = this.motion.matches ? 1 : cubic((now - tween.start) / tween.duration);
      this.applyCameraFrame(this._v.copy(tween.from).lerp(this.wantTarget, progress), lerp(tween.height, this.fhWant, progress));
      if (tween.pose) {
        if (progress === 1) this.clearOrbitDamping();
        this.camera.quaternion.copy(tween.pose.from).slerp(tween.pose.to, progress);
        this.camera.position.set(0, 0, 40).applyQuaternion(this.camera.quaternion).add(this.target);
        this.camera.zoom = lerp(tween.pose.zoom, 1, progress);
        this.applyProj();
      }
      if (progress === 1) this.cameraTween = null;
      if (tween.pose) return;
    }
    this.controls.update();
  }

  /* ---------------- Szene laden ---------------- */
  load(def) {
    this.s = null;
    this.camPlaced = false;
    this.fhWant = null;
    this.fh = 0;
    this.cameraTween = null;
    this._flowRemain = 0;
    this.setHover(null);
    this.disposeObj(this.root);
    this.root.clear();
    this.retiring = []; this.zones = []; this.parcel = null;
    this.inkRetired = []; this.devList = []; this.maxHop = 0;
    this.ink.visible = false; this.ink.geometry.setDrawRange(0, 0);
    this.ov.querySelectorAll('.leaving').forEach((el) => el.remove());
    this.dockW = this.dockH = 0;
    this.dockTop = this.h || 0;
    this.clearTags();
    this.dev = {}; this.links = []; this.flows = []; this.extra = null; this.pickables = []; this.hoverMeshes = [];
    this.def = def;
    this.dir = new THREE.Vector3(...(def.view?.dir || [0.38, 1.1, 1.3])).normalize();
    this.homeDir = this.dir.clone();
    this.paused = this.motion.matches;
    this.devK = def.type === 'net' ? this.deviceScale(def) : 1;
    if (def.type === 'net') this.buildNet(def);
    this.autoDir = this.autoNet = def.type === 'net' && !def.view?.dir;
    if (def.type === 'octet') this.buildOctet(def);
    if (def.type === 'subnet') this.buildSubnet(def);
    if (def.type === 'addr') this.buildAddr(def);
  }

  /* ---------- Netzwerk ---------- */
  buildNet(def) {
    for (const d of def.devices) {
      const g = new THREE.Group();
      g.position.set(d.pos[0], 0, d.pos[1]);
      const plateMat = this.toon(C.plate);
      const dev = { def: d, g, plateMat, ports: [], top: 1 };
      const isRouter = d.kind === 'router';
      const plateGeo = isRouter ? new THREE.CylinderGeometry(1.05, 1.05, 0.28, 48).translate(0, 0.14, 0) : this.rounded(d.kind === 'switch' ? 2.7 : 2.0, 1.7, 0.24);
      g.add(this.part(plateGeo, plateMat));
      const body = this.toon(C.body), dark = this.toon(C.dark);
      if (d.kind === 'pc') {
        const base = this.part(new THREE.BoxGeometry(1.15, 0.07, 0.78), body);
        base.position.set(0, 0.34, 0.08); g.add(base);
        const keys = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.38).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#d9d9db' }));
        keys.position.set(0, 0.378, 0.04); g.add(keys);
        const hinge = new THREE.Group(); hinge.position.set(0, 0.37, -0.31); hinge.rotation.x = -0.22; g.add(hinge);
        const lid = this.part(new THREE.BoxGeometry(1.15, 0.8, 0.06), dark); lid.position.set(0, 0.4, 0); hinge.add(lid);
        const scr = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.64), this.toon(d.screen || C.screen)); scr.position.set(0, 0.4, 0.032); hinge.add(scr);
        dev.screen = scr;
        dev.top = 1.25;
      } else if (d.kind === 'switch') {
        const b = this.part(new THREE.BoxGeometry(2.1, 0.34, 0.95), body); b.position.y = 0.45; g.add(b);
        const n = d.ports || 4;
        for (let i = 0; i < n; i++) {
          const pm = this.toon(C.off);
          const p = this.part(new THREE.BoxGeometry(0.2, 0.14, 0.04), pm, { outline: false });
          p.position.set(-0.75 + i * (1.5 / Math.max(1, n - 1)), 0.44, 0.49); g.add(p);
          dev.ports.push(pm);
        }
        for (const [z, rot] of [[-0.18, 0], [0.12, Math.PI]]) {
          const a = this.arrow(0.7, 0.07); a.position.set(0, 0.625, z); a.rotation.y = rot; g.add(a);
        }
        dev.top = 0.85;
      } else if (d.kind === 'router') {
        const b = this.part(new THREE.CylinderGeometry(0.72, 0.72, 0.42, 40), body); b.position.y = 0.5; g.add(b);
        for (let i = 0; i < 4; i++) {
          const a = this.arrow(0.4, 0.07); const ang = i * Math.PI / 2 + Math.PI / 4;
          const out = i % 2 === 0;
          a.position.set(Math.cos(ang) * 0.38, 0.715, Math.sin(ang) * 0.38);
          a.rotation.y = -ang + (out ? 0 : Math.PI);
          g.add(a);
        }
        dev.top = 0.95;
      } else if (d.kind === 'server') {
        const b = this.part(new THREE.BoxGeometry(0.85, 1.35, 0.95), body); b.position.y = 0.95; g.add(b);
        for (let i = 0; i < 3; i++) {
          const s = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.06, 0.01), new THREE.MeshBasicMaterial({ color: C.dark }));
          s.position.set(0, 1.35 - i * 0.22, 0.48); g.add(s);
        }
        const led = new THREE.Mesh(new THREE.CircleGeometry(0.045, 16), new THREE.MeshBasicMaterial({ color: C.green }));
        led.position.set(0.25, 0.55, 0.48); g.add(led);
        dev.top = 1.75;
      } else if (d.kind === 'firewall') {
        const brick = this.toon('#f2c3b0');
        for (let row = 0; row < 3; row++) {
          const n = row % 2 ? 2 : 3, w = row % 2 ? 0.74 : 0.49;
          for (let k = 0; k < n; k++) {
            const b = this.part(new THREE.BoxGeometry(w - 0.04, 0.27, 0.62), brick);
            b.position.set(-0.75 + w / 2 + k * w + (row % 2 ? 0.01 : 0), 0.44 + row * 0.29, 0); g.add(b);
          }
        }
        dev.top = 1.4;
      } else if (d.kind === 'cloud') {
        const m = this.toon('#ffffff');
        for (const [x, y, z, r] of [[0, 0.95, 0, 0.62], [-0.62, 0.72, 0.1, 0.45], [0.62, 0.72, -0.05, 0.48], [-0.2, 0.7, 0.42, 0.4], [0.3, 0.68, -0.4, 0.42]]) {
          const sp = this.part(new THREE.SphereGeometry(r, 24, 16), m, { edges: 0 });
          sp.position.set(x, y, z); g.add(sp);
        }
        dev.top = 1.6;
      } else if (d.kind === 'ap') {
        const b = this.part(new THREE.CylinderGeometry(0.55, 0.6, 0.16, 40), body); b.position.y = 0.36; g.add(b);
        const led = new THREE.Mesh(new THREE.CircleGeometry(0.07, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: C.green }));
        led.position.y = 0.445; g.add(led);
        dev.waves = [];
        for (let i = 0; i < 3; i++) {
          const w = new THREE.Mesh(new THREE.TorusGeometry(0.35 + i * 0.22, 0.03, 6, 28, Math.PI * 0.6), new THREE.MeshBasicMaterial({ color: C.green, transparent: true }));
          w.rotation.z = Math.PI * 0.2; w.position.set(0, 0.6, 0); g.add(w); dev.waves.push(w);
        }
        dev.top = 1.4;
      }
      const sh = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.8).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false }));
      sh.position.y = 0.005; sh.renderOrder = -1; g.add(sh);
      // Puls-Ring für "aktiv"
      const ring = new THREE.Mesh(new THREE.RingGeometry(1.25, 1.36, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: C.green, transparent: true, opacity: 0, depthWrite: false }));
      ring.position.y = 0.02; g.add(ring); dev.ring = ring;
      g.traverse((mesh) => {
        if (mesh.isMesh && mesh.material !== this.outlineMat && mesh !== sh && mesh !== ring) {
          mesh.userData.device = dev;
          this.hoverMeshes.push(mesh);
        }
      });
      // Empfangs-Puls: eigener Ring (getrennt vom Hervorhebungs-Ring), startet bei jeder Paket-Landung
      const pulse = new THREE.Mesh(new THREE.RingGeometry(1.04, 1.12, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: C.green, transparent: true, opacity: 0, depthWrite: false }));
      pulse.position.y = 0.03; pulse.visible = false; g.add(pulse); dev.pulse = pulse;
      dev.hitAge = Infinity; dev.hitCol = COL_RUST;
      this.root.add(g);
      this.dev[d.id] = dev;
      this.devList.push(dev);
      // Label hängt an der Vorderkante der Grundplatte (skaliert mit dem Zoom) statt fest 56 px unter der Mitte
      dev.top *= this.devK;
      const front = (isRouter ? 1.05 : 0.85) * this.devK;
      dev.name = this.tag(d.label || d.id, 'name', (o) => o.set(g.position.x, g.position.y, g.position.z + front), 0, 0);
      dev.name.below = 6; dev.name.dev = dev;
      // Gerät auch per Tastatur/Touch über sein Namensschild untersuchen
      if (this.onDevice) {
        dev.name.el.tabIndex = 0;
        dev.name.el.setAttribute('role', 'button');
        dev.name.el.setAttribute('aria-label', `${d.label || d.id} untersuchen`);
        const open = () => { if (dev.visible !== false) this.onDevice?.(this.inspect(d.id)); };
        dev.name.el.addEventListener('click', open);
        dev.name.el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); open(); } });
      }
    }
    for (const L of def.links) {
      const [a, b, o = {}] = L;
      const lane = this.laneOf(a, b, o.off);
      const A = this.dev[a].g.position.clone().add(lane), B = this.dev[b].g.position.clone().add(lane);
      const curve = new THREE.LineCurve3(new THREE.Vector3(A.x, 0.07, A.z), new THREE.Vector3(B.x, 0.07, B.z));
      const KIND = { utp: ['#7d93ad', 0.05], fiber: ['#e8a33a', 0.045], trunk: ['#46464b', 0.075], console: ['#7fb3d5', 0.035] };
      const [base, rad] = KIND[o.kind] || [C.cable, 0.045];
      const link = { a, b, key: o.key, off: o.off, A, B, heat: 0, base, level: 1 };
      const mat = this.waveToon(base, link, A, B);
      // Rohr bleibt grob (Welle wird im Fragment berechnet) – gleiche Dreieckszahl wie zuvor
      const mesh = this.part(new THREE.TubeGeometry(curve, 8, rad, 10), mat, { edges: 0 });
      this.root.add(mesh);
      Object.assign(link, { mat, mesh, outline: mesh.children[1], color: mat.color.clone() });
      this.maxHop = Math.max(this.maxHop, Math.hypot(B.x - A.x, B.z - A.z));
      if (o.lb) link.tl = this.tag(o.lb, 'lnk', (v) => v.copy(A).lerp(B, o.lbAt ?? 0.5).setY(0.1), 0, 12);
      link.tx = this.tag('✕', 'xport', (v) => v.copy(B).lerp(A, o.pb ? 0.5 : 0.24).setY(0.15), 0, o.pb ? -18 : 0);
      link.txPos = link.tx.pos;
      // Port labels keep a minimum distance from the device body, so on short links
      // (and narrow screens) they sit on the cable instead of on top of the switch
      const len = Math.hypot(B.x - A.x, B.z - A.z) || 1;
      const portT = (base) => Math.min(this.w && this.w < 560 ? 0.38 : 0.45, Math.max(base, 1.3 * this.devK / len));
      if (o.pa) link.ta = this.tag(o.pa, 'port', (v) => v.copy(A).lerp(B, portT(0.3)).setY(0.1));
      if (o.pb) link.tb = this.tag(o.pb, 'port', (v) => v.copy(B).lerp(A, portT(0.26)).setY(0.1), 0, 0);
      // Kabel merken: Schilder weichen nur entlang ihres eigenen Kabels aus
      if (link.ta) link.ta.slide = [A, B];
      if (link.tb) link.tb.slide = [B, A];
      if (link.tl) link.tl.slide = [A, B];
      link.tx.slide = [B, A];
      this.links.push(link);
    }
  }

  /** Seitlicher Versatz für parallele Kabel zwischen denselben zwei Geräten. */
  laneOf(a, b, off = 0) {
    const A = this.dev[a].g.position, B = this.dev[b].g.position;
    return new THREE.Vector3(A.z - B.z, 0, B.x - A.x).normalize().multiplyScalar(off);
  }
  hopCurve(a, b, link) {
    const A = this.dev[a], B = this.dev[b];
    const lane = link?.off ? this.laneOf(link.a, link.b, link.off) : new THREE.Vector3();
    const pa = A.g.position.clone().add(lane), pb = B.g.position.clone().add(lane);
    const dir = pb.clone().sub(pa).setY(0);
    const off = Math.min(1.15, dir.length() * 0.28);
    dir.normalize();
    const y = 0.42;
    return new THREE.CatmullRomCurve3([
      new THREE.Vector3(pa.x, A.top * 0.7, pa.z),
      new THREE.Vector3(pa.x + dir.x * off, y, pa.z + dir.z * off),
      new THREE.Vector3(pb.x - dir.x * off, y, pb.z - dir.z * off),
      new THREE.Vector3(pb.x, B.top * 0.7, pb.z),
    ], false, 'centripetal', 0.2);
  }
  linkOf(a, b, via) {
    const hits = this.links.filter((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a));
    return hits.find((l) => via && l.key === via) || hits[0];
  }
  /** Zustand eines Kabels setzen (auch mitten im Schritt, siehe `late`). */
  setLinkState(l, state) {
    l.state = state;
    l.tx.hidden = !l.visible || !(state === 'blocked' || state === 'down' || state === 'errdis') || (l.hasRoles && state === 'blocked');
    if (l.tb) l.tb.dy = l.tx.hidden ? 0 : 14;
    l.tx.el.textContent = state === 'blocked' ? '✕ blockiert' : state === 'errdis' ? '✕ gesperrt' : '✕ Ausfall';
    l.tx.sz = null;
    l.tx.pos = state === 'down' ? (v) => v.copy(l.A).lerp(l.B, 0.62).setY(0.15) : l.txPos;
  }

  parcelMesh(layers, color) {
    const g = new THREE.Group();
    const base = 0.32;
    if (!layers || !layers.length) {
      const p = this.part(new THREE.BoxGeometry(base + 0.06, base, base + 0.06), this.toon(color || FLOW.data));
      g.add(p);
      return g;
    }
    layers.forEach((l, i) => {
      const s = base + i * 0.14;
      const geo = new THREE.BoxGeometry(s * 1.25, s, s);
      const outer = i === layers.length - 1;
      const mat = this.toon(LAYER[l].c, i === 0 ? {} : { transparent: true, opacity: 0.42, depthWrite: false });
      const p = this.part(geo, mat, { outline: i === 0 && layers.length === 1, edges: 28 });
      p.renderOrder = i;
      p.userData.layer = l;
      g.add(p);
    });
    return g;
  }

  /* ---------- Oktett ---------- */
  buildOctet() {
    const vals = [128, 64, 32, 16, 8, 4, 2, 1];
    this.extra = { kind: 'octet', bits: [], target: null };
    vals.forEach((v, i) => {
      const x = -5.6 + i * 1.6;
      const plate = this.toon(C.plate);
      const pl = this.part(this.rounded(1.3, 1.3, 0.22, 0.18), plate);
      pl.position.set(x, 0, 0); this.root.add(pl);
      pl.userData.mesh.userData.i = i;
      const mat = this.toon(C.off);
      const geo = new THREE.BoxGeometry(0.9, 1, 0.9).translate(0, 0.5, 0);
      const blk = this.part(geo, mat);
      blk.position.set(x, 0.27, 0);
      blk.scale.y = 0.25;
      blk.userData.i = i;
      this.root.add(blk);
      this.pickables.push(blk.userData.mesh);
      blk.userData.mesh.userData.i = i;
      const b = { v, x, mat, plate, blk, on: 0, h: 0.25, bitTag: null };
      b.valTag = this.tag(String(v), 'val', (o) => o.set(x, 0, 0.75), 0, 16);
      b.bitTag = this.tag('0', 'bit', (o) => o.set(x, 0.27 + b.h + 0.05, 0), 0, -14);
      this.extra.bits.push(b);
    });
    this.extra.sum = this.tag('', 'sum', (o) => o.set(0, 3.2, -0.9));
    this.pickables = this.root.children.filter((c) => c.userData.mesh && c.userData.mesh.userData.i != null).map((c) => c.userData.mesh);
  }

  /* ---------- Subnetz-Balken ---------- */
  buildSubnet(def) {
    const base = this.part(this.rounded(17.2, 2.6, 0.2, 0.25), this.toon(C.plate));
    base.position.set(0, 0, 0); this.root.add(base);
    this.extra = { kind: 'subnet', blocks: [], unit: 16 / 256, net: def.net || '192.168.10' };
    this.tag(`${this.extra.net}.0`, 'port', (o) => o.set(-8, 0.2, 1.4), 0, 14);
    this.tag(`${this.extra.net}.255`, 'port', (o) => o.set(8, 0.2, 1.4), 0, 14);
  }
  setSubnet(s) {
    const E = this.extra;
    const key = JSON.stringify([s.prefix, s.hi, s.ends, s.blocks]);
    if (E.key !== key) {
      for (const b of E.blocks) { this.root.remove(b.g); this.disposeObj(b.g); }
      this.clearTags((t) => t.sub);
      E.blocks = [];
      let list;
      if (s.blocks) {
        let st = 0; list = s.blocks.map((b) => { const o = { start: st, size: b.size, label: b.label }; st += b.size; return o; });
        if (st < 256) list.push({ start: st, size: 256 - st, free: true });
      } else {
        const n0 = 2 ** (s.prefix - 24), sz = 256 / n0;
        list = Array.from({ length: n0 }, (_, k) => ({ start: k * sz, size: sz }));
      }
      const n = list.length;
      const pal = ['#cfe3b2', '#d9cdf0', '#fcdcbd', '#cfe0f3'];
      for (let k = 0; k < n; k++) {
        const L = list[k], size = L.size;
        const g = new THREE.Group();
        const x0 = -8 + L.start * E.unit, len = Math.max(0.05, size * E.unit - (n > 1 ? 0.07 : 0));
        const hi = s.hi === k;
        const col = L.free ? '#e5e5e7' : hi ? '#a6d38b' : (n === 1 ? '#e0e0e2' : pal[k % 4]);
        const blk = this.part(new THREE.BoxGeometry(len, 0.55, 1.7).translate(len / 2, 0.275, 0), this.toon(col));
        g.add(blk);
        if (s.ends) {
          const w = Math.max(E.unit, 0.05);
          const na = this.part(new THREE.BoxGeometry(w, 0.8, 1.7).translate(w / 2, 0.4, 0), this.toon('#5b9bd5'), { edges: 0 });
          const ba = this.part(new THREE.BoxGeometry(w, 0.8, 1.7).translate(-w / 2 + len, 0.4, 0), this.toon(C.rust), { edges: 0 });
          g.add(na, ba);
        }
        g.position.set(x0, 0.24, 0);
        g.scale.y = 0.001;
        this.root.add(g);
        E.blocks.push({ g, k, hi });
        if (L.free) { const t = this.tag('frei', 'mini free', (o) => o.set(x0 + len / 2, 0.7, 0), 0, 0); t.sub = true; }
        else if (n <= 8 || s.blocks) {
          const start = L.start;
          const t = this.tag(L.label ? `.${start} <small>${L.label}</small>` : `.${start}<small>/${s.prefix}</small>`, 'blk' + (hi ? ' hi' : ''), (o) => o.set(x0 + len / 2, 0.9, -0.2), 0, s.blocks ? -10 - (k % 2) * 26 : -10);
          t.sub = true;
          if (s.ends && n <= 4) {
            const tn = this.tag(`Netz .${start}`, 'mini net', (o) => o.set(x0, 0.9, 0.9), 18, 8); tn.sub = true;
            const tb = this.tag(`Broadcast .${start + size - 1}`, 'mini bc', (o) => o.set(x0 + len, 0.9, 0.9), -30, 26); tb.sub = true;
          }
        }
      }
      E.key = key;
      E.born = this.t;
    }
    // Zeiger auf eine Host-Adresse
    if (E.markVal !== s.mark) {
      if (E.marker) { this.root.remove(E.marker); this.disposeObj(E.marker); E.markerTag.el.remove(); this.tags = this.tags.filter((t) => t !== E.markerTag); E.marker = null; }
      if (s.mark != null) {
        const x = -8 + (s.mark + 0.5) * E.unit;
        const m = this.part(new THREE.ConeGeometry(0.22, 0.5, 4).rotateX(Math.PI), this.toon('#e5534b'));
        m.position.set(x, 1.6, 0);
        this.root.add(m);
        E.marker = m;
        E.markerTag = this.tag(`.${s.mark}`, 'pin', (o) => o.set(x, 1.95, 0), 0, -14);
      }
      E.markVal = s.mark;
    }
  }

  /* ---------- 32-Bit-Adresse ---------- */
  buildAddr() {
    const E = this.extra = { kind: 'addr', bits: [], octTags: [], maskTags: [] };
    const W = 0.46, GAP = 0.62, x0 = -(32 * W + 3 * GAP) / 2 + W / 2;
    for (let o = 0; o < 4; o++) {
      const cx = x0 + (o * 8 + 3.5) * W + o * GAP;
      const pl = this.part(this.rounded(8 * W + 0.3, 1.5, 0.18, 0.16), this.toon(C.plate));
      pl.position.set(cx, 0, 0); this.root.add(pl);
      E.octTags.push(this.tag('', 'blk', (v) => v.set(cx, 1.25, -0.3), 0, -8));
      E.maskTags.push(this.tag('', 'val', (v) => v.set(cx, 0, 0.95), 0, 14));
    }
    for (let i = 0; i < 32; i++) {
      const o = Math.floor(i / 8), x = x0 + i * W + o * GAP;
      const mat = this.toon(C.off);
      const b = this.part(new THREE.BoxGeometry(W - 0.08, 1, 0.9).translate(0, 0.5, 0), mat);
      b.position.set(x, 0.22, 0); b.scale.y = 0.2; this.root.add(b);
      E.bits.push({ b, mat, x, h: 0.2, on: 0 });
    }
    const cut = this.part(new THREE.BoxGeometry(0.06, 1.6, 1.4).translate(0, 0.8, 0), this.toon('#e5534b'), { edges: 0 });
    cut.visible = false; this.root.add(cut); E.cut = cut;
    E.net = this.tag('Netzanteil', 'side net', (v) => v.set(E.netX ?? 0, 2.3, -0.3), 0, -26);
    E.host = this.tag('Hostanteil', 'side host', (v) => v.set(E.hostX ?? 0, 2.3, -0.3), 0, -26);
    E.W = W; E.GAP = GAP; E.x0 = x0;
  }
  setAddr(s) {
    const E = this.extra;
    E.s = s;
    E.ips = [s.ip, s.alt].filter(Boolean);
    E.prefix = s.prefix;
    const p = s.prefix;
    E.net.hidden = E.host.hidden = p == null;
    E.cut.visible = p != null && p > 0 && p < 32;
    if (p != null) {
      const xb = (i) => E.x0 + i * E.W + Math.floor(i / 8) * E.GAP;
      E.cut.position.set((xb(p - 1) + xb(p)) / 2, 0.2, 0);
      E.netX = (xb(0) + xb(p - 1)) / 2; E.hostX = (xb(p) + xb(31)) / 2;
      E.net.el.textContent = `Netzanteil /${p}`; E.host.el.textContent = `Hostanteil ${32 - p} Bit`;
      E.net.sz = E.host.sz = null;
      const mask = [0, 1, 2, 3].map((o) => { const n = Math.max(0, Math.min(8, p - o * 8)); return 256 - 2 ** (8 - n); });
      E.maskTags.forEach((t, o) => { t.el.textContent = mask[o]; t.hidden = false; t.sz = null; });
    } else E.maskTags.forEach((t) => { t.hidden = true; });
  }

  /* ---------------- Schritt anwenden ---------------- */
  step(s, replay = false, forcePlay = false) {
    const initial = !this.s;
    const fade = !initial && !this.motion.matches;
    const now = performance.now();
    this.s = s;
    this.t = 0;
    this.flowStart = 0;
    this._flowRemain = 0;
    this.restAt = 0;
    this.staticFrame = false;
    if (forcePlay) this._paused = false;
    this.setHover(null);
    this.clearRetiring();
    this.ov.querySelectorAll('.leaving').forEach((el) => el.remove());
    if (fade) for (const tag of this.tags) if (tag.stepTag) this.retireTag(tag);
    this.clearTags((t) => t.stepTag);
    for (const zg of this.zones) { this.root.remove(zg); this.disposeObj(zg); }
    this.zones = [];
    this.inkRetired = this.inkRetired.filter((r) => now - r.now < EXIT_MS);
    // Empfangs-Pulse zurücksetzen, damit ein Schrittwechsel/Replay nicht mit altem Nachklang startet
    for (const d of this.devList) { d.hitAge = Infinity; d.bump = 0; if (d.pulse) d.pulse.visible = false; }
    for (const f of this.flows) {
      this.retireObject(f.g, now, fade);
      // Spur nicht hart abschneiden: sie verblasst zusammen mit dem alten Paket
      if (fade && f.lastLt > 0 && f.lastLt < f.total) this.inkRetired.push({ f, now });
    }
    this.flows = [];
    if (this.parcel) { this.retireObject(this.parcel.g, now, fade); this.parcel = null; }
    this.view = { w: 12, h: 7, ...this.def.view, ...s.view };
    const stepTag = (html, cls, pos, dx, dy) => { const t = this.tag(html, cls, pos, dx, dy); t.stepTag = true; return t; };

    if (this.def.type === 'net') {
      const show = s.show || Object.keys(this.dev);
      let added = 0, linked = 0, settle = fade ? EXIT_MS : 0;
      for (const [id, d] of Object.entries(this.dev)) {
        const visible = show.includes(id);
        if (d.visible !== visible) {
          const delay = visible ? Math.min(added++ * 35, 105) : 0;
          this.reveal(d, visible, now + delay, visible ? 420 : 300, fade);
          if (fade && visible) settle = Math.max(settle, delay + 420);
        }
        d.hi = (s.hi || []).includes(id);
        d.bump = 0;
        d.plateColor = new THREE.Color(d.hi ? C.plateHi : C.plate);
        const sub = (s.subs && s.subs[id] !== undefined) ? s.subs[id] : d.def.sub;
        const name = `${d.def.label || d.def.id}${sub ? `<span class="ip">${sub}</span>` : ''}`;
        if (d.name.html !== name) {
          if (fade && visible) this.retireTag(d.name);
          d.name.el.innerHTML = d.name.html = name;
          d.name.el.classList.remove('shown');
          d.name._vis = undefined;
          d.name.animation?.cancel();
          if (fade && visible) d.name.animation = d.name.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: EXIT_MS, easing: 'ease-out' });
          d.name.sz = null;
        }
        d.ports.forEach((pm, i) => pm.color.set((s.ports && s.ports[id] && s.ports[id][i]) || C.off));
        if (d.screen) d.screen.material.color.set((s.screens && s.screens[id]) || d.def.screen || C.screen);
      }
      let lateEnd = 0;
      for (const l of this.links) {
        const visible = this.dev[l.a].visible && this.dev[l.b].visible;
        if (l.visible !== visible) {
          const delay = visible ? 110 + Math.min(linked++ * 30, 120) : 0;
          this.reveal(l, visible, now + delay, visible ? 360 : 260, fade);
          if (fade && visible) settle = Math.max(settle, delay + 360);
        }
        l.heat = 0;
        if (l.ta) l.ta.hidden = !l.visible || s.portTags === false;
        if (l.tb) l.tb.hidden = !l.visible || s.portTags === false;
        if (l.tl) l.tl.hidden = !l.visible || s.linkLabels === false;
        const ls = s.links || {};
        // [vorher, nachher, Sekunde]: das Kabel wechselt seinen Zustand während des Schritts
        const raw = ls[l.key] || ls[l.a + '-' + l.b] || ls[l.b + '-' + l.a] || null;
        l.late = Array.isArray(raw) ? { from: raw[0], to: raw[1], at: raw[2] } : null;
        if (l.late) lateEnd = Math.max(lateEnd, l.late.at);
        const roles = (s.roles || {})[l.a + '-' + l.b];
        l.hasRoles = !!roles;
        if (roles && l.visible) {
          const A = this.dev[l.a].g.position, Bp = this.dev[l.b].g.position;
          roles.forEach((r, i) => { if (!r) return; const [p0, p1] = i ? [Bp, A] : [A, Bp]; stepTag(r, 'role r-' + r, (v) => v.copy(p0).lerp(p1, 0.27).setY(0.15)).slide = [p0, p1]; });
        }
        this.setLinkState(l, l.late ? l.late.from : raw);
      }
      let end = 0;
      const fan = new Map();
      for (const f of s.flows || []) {
        const hop = f.hop || 1.0;
        // Auffächern: Kopien, die gleichzeitig vom selben Gerät starten, gehen gestaffelt los (60 ms je Kopie, max. 180 ms)
        const fanKey = `${f.path[0]}@${f.at || 0}`, nth = fan.get(fanKey) || 0;
        fan.set(fanKey, nth + 1);
        const at = (f.at || 0) + (this.motion.matches ? 0 : Math.min(nth * STAGGER, STAGGER_MAX));
        const antic = Math.min(ANTIC, hop * 0.15);
        const curves = [];
        for (let i = 0; i < f.path.length - 1; i++) {
          const A = this.dev[f.path[i]].g.position, B = this.dev[f.path[i + 1]].g.position;
          const len = Math.hypot(B.x - A.x, B.z - A.z), link = this.linkOf(f.path[i], f.path[i + 1], f.via);
          curves.push({
            c: this.hopCurve(f.path[i], f.path[i + 1], link), link, len,
            fwd: !link || link.a === f.path[i],
            yaw: Math.atan2(-(B.z - A.z), B.x - A.x),
            // gleich wahrgenommenes Tempo: kurze Hops fliegen kürzer (√-Skalierung) und ruhen dafür länger am Ziel
            // (Obergrenze 0.88 statt 1.0: auch der längste Hop behält Ruhe für die Ankunftsreaktion;
            //  Untergrenze 0.45, damit ein kurzer Hop nicht zum Zucken wird)
            flight: (hop - antic) * Math.min(0.88, Math.max(0.45, 0.88 * Math.sqrt(len / Math.max(this.maxHop, len, 1e-3)))),
            // Bogen wächst mit der Strecke (ballistisch glaubwürdig), bleibt aber flach genug fürs Kabel
            arc: Math.min(0.42, Math.max(0.22, 0.16 + 0.045 * len)),
          });
        }
        const g = this.parcelMesh(f.layers, FLOW[f.kind] || f.color);
        g.visible = false;
        g.rotation.order = 'YZX';
        this.root.add(g);
        const fl = { ...f, g, curves, hop, at, antic, total: curves.length * hop, lastLt: -1, landedHop: -1 };
        const last = curves.length - 1;
        fl.landFinal = last >= 0 ? last * hop + antic + curves[last].flight : 0;
        fl.col = new THREE.Color(f.layers ? LAYER[f.layers[f.layers.length - 1]].c : (FLOW[f.kind] || f.color || FLOW.data));
        fl.waveCol = fl.col.clone().lerp(COL_RUST, 0.35);
        if (f.drop) { fl.dropAt = new THREE.Vector3(); this.packetPosition(fl, fl.landFinal, fl.dropAt); }
        if (f.tagHop) {
          const outer = 0.32 + Math.max(0, (f.layers || []).length - 1) * 0.14;
          const band = this.part(new THREE.BoxGeometry(outer * 1.25 + 0.08, 0.1, outer + 0.08), this.toon(f.tagColor || C.violet), { edges: 28 });
          band.visible = false; g.add(band); fl.band = band;
        }
        if (f.label || f.labels) fl.tag = stepTag(f.label || f.labels[0], 'pkt ' + (f.kind || ''), (v) => v.copy(g.position), 0, -30);
        if (f.drop) fl.x = stepTag('✕', 'drop', (v) => v.copy(g.position), 0, 0);
        this.flows.push(fl);
        end = Math.max(end, at + fl.total + (f.hold || 0));
      }
      this.cycle = this.flows.length ? end + 1.8 : Infinity;
      if (this.flows.length && !replay) this.flowStart = now + settle;
      this.restAt = Math.max(lateEnd, this.flows.length ? end + 0.61 : 0);
      if (s.parcel) {
        const p = s.parcel;
        this.restAt = Math.max(this.restAt, p.unwrap ? 0.6 + (p.layers.length - 1) * 0.9 : 0.7);
        const g = this.parcelMesh(p.layers);
        const dev = this.dev[p.at];
        g.position.copy(dev.g.position).setY(dev.top + 0.9);
        g.scale.setScalar(1.5);
        this.root.add(g);
        this.parcel = { g, dev, p };
        if (p.tags !== false) {
          p.layers.forEach((l, i) => {
            const s0 = (0.32 + i * 0.13) * 1.5;
            const tg = stepTag(`<b style="background:${LAYER[l].c}"></b>${(p.names && p.names[l]) || LAYER[l].name}`, 'layer', (v) => v.copy(g.position), (dev.g.position.x > 0 ? -1 : 1) * (this.w < 560 ? 85 : 120), (i - (p.layers.length - 1) / 2) * -25);
            tg.delay = i === p.layers.length - 1 ? 0.5 : 0;
          });
        }
      }
      for (const [id, tb] of Object.entries(s.tables || {})) {
        const dev = this.dev[id];
        const rows = tb.rows.map((r) => {
          const cells = Array.isArray(r) ? r : r.c;
          const at = Array.isArray(r) ? 0 : (r.at || 0), hi = !Array.isArray(r) && r.hi;
          this.restAt = Math.max(this.restAt, at);
          return `<tr data-at="${at}" class="${hi ? 'hi' : ''}">${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
        }).join('');
        const empty = tb.rows.length ? '' : `<tr class="empty"><td colspan="${tb.cols.length}">(leer)</td></tr>`;
        const html = `<div class="th">${tb.title}</div><table><tr>${tb.cols.map((c) => `<th>${c}</th>`).join('')}</tr>${rows}${empty}</table>`;
        const tt = stepTag(html, 'table fixed', null);
        tt.fixed = true;
        tt.rows = [...tt.el.querySelectorAll('tr[data-at]')].map((tr) => [tr, +tr.dataset.at]);
      }
      for (const z of s.zones || []) {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const id of z.ids) { const p = this.dev[id].g.position; x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
        const m = z.pad ?? 1.7, w = x1 - x0 + m * 2, d = z1 - z0 + m * 2;
        const zg = new THREE.Group();
        const sh = new THREE.Shape(); const r = 0.6, X = -w / 2, Y = -d / 2;
        sh.moveTo(X + r, Y); sh.lineTo(X + w - r, Y); sh.quadraticCurveTo(X + w, Y, X + w, Y + r); sh.lineTo(X + w, Y + d - r); sh.quadraticCurveTo(X + w, Y + d, X + w - r, Y + d);
        sh.lineTo(X + r, Y + d); sh.quadraticCurveTo(X, Y + d, X, Y + d - r); sh.lineTo(X, Y + r); sh.quadraticCurveTo(X, Y, X + r, Y);
        const fill = new THREE.Mesh(new THREE.ShapeGeometry(sh, 8).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: z.color, transparent: true, opacity: 0.24, depthWrite: false }));
        const pts = sh.getPoints(16).map((q) => new THREE.Vector3(q.x, 0, -q.y));
        const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: z.color, dashSize: 0.3, gapSize: 0.12, linewidth: 2 }));
        line.computeLineDistances();
        zg.add(fill, line); zg.position.set((x0 + x1) / 2, 0.012, (z0 + z1) / 2); zg.renderOrder = -2;
        this.root.add(zg); this.zones.push(zg);
        if (z.label) stepTag(z.label, 'zone', (v) => v.set(x0 - m + 0.4, 0.05, z0 - m + 0.3), 0, this._narrowMq.matches ? -14 : 0).el.style.background = z.color;
      }
      if (s.term) {
        const lines = s.term.lines.map((ln, i) => `<div style="animation-delay:${i * 0.35}s">${ln.replace(/&/g, '&amp;').replace(/</g, '&lt;') || '&nbsp;'}</div>`).join('');
        stepTag(`<div class="th">${s.term.title}</div><div class="tb">${lines}<span class="cur">▋</span></div>`, 'term fixed' + (this._paused ? ' instant' : ''), null).fixed = true;
      }
      for (const n of s.notes || []) {
        const dev = this.dev[n.at];
        const t = stepTag(n.text, 'note ' + (n.cls || ''), (v) => v.copy(dev.g.position).setY(dev.top + 0.4), n.dx || 0, n.dy ?? -46);
        t.delay = n.t || 0;
      }
    }

    if (this.def.type === 'octet') {
      const E = this.extra;
      E.interactive = !!s.interactive;
      E.target = s.target ?? null;
      E.seq = !!s.seq;
      const bits = (s.bits || '00000000').split('').map(Number);
      E.bits.forEach((b, i) => { b.want = bits[i]; if (!s.seq) b.on = bits[i]; b.hiCol = (s.hiCols || []).includes(i); });
      this.cycle = s.seq ? 8 * 0.7 + 2.4 : Infinity;
      if (s.seq) this.restAt = 0.5 + 8 * 0.7;
      if (s.seq) E.bits.forEach((b) => { b.on = 0; });
      for (const n of s.notes || []) {
        const t = stepTag(n.text, 'note ' + (n.cls || ''), (v) => v.set(n.pos[0], n.pos[1], n.pos[2]), 0, 0);
        t.delay = n.t || 0;
      }
      this.updateOctetSum();
    }

    if (this.def.type === 'addr') {
      this.setAddr(s);
      this.cycle = s.alt ? 3.2 : Infinity;
    }
    if (this.def.type === 'subnet') {
      this.setSubnet(s);
      this.cycle = Infinity;
      for (const n of s.notes || []) {
        const t = stepTag(n.text, 'note ' + (n.cls || ''), (v) => v.set(n.pos[0], n.pos[1], n.pos[2]), 0, 0);
        t.delay = n.t || 0;
      }
    }
    for (const tag of this.tags) this.restAt = Math.max(this.restAt, tag.delay || 0);
    this.measureDock();
    if (!replay) this.fit(initial);
    // Pakete starten, wenn die Kamera schon abbremst (80 %), statt nach komplettem Stillstand: überlappende Handlung
    if (this.flowStart && this.cameraTween) this.flowStart = Math.max(this.flowStart, this.cameraTween.start + this.cameraTween.duration * 0.8);
    if (this.flowStart && this._paused) this._flowRemain = Math.max(0, this.flowStart - now);
    if (initial) this.resetCamera(true);
    if (this.motion.matches && !replay && !forcePlay) this.showRestFrame();
  }

  /** Tabellen und Terminal vollständig zeigen: nach oben neben die Kennzahlen rücken, enger setzen, sonst scrollen. */
  placeDock(narrow, ch = this.overlayControlHeight()) {
    const d = this.dock;
    d.classList.remove('tight');
    d.style.bottom = narrow ? '' : (ch ? '54px' : '12px');
    d.style.top = narrow ? '' : ((this._mHeight || 40) + 22) + 'px';
    const over = () => d.scrollHeight > d.clientHeight + 1;
    if (!narrow && d.children.length && over()) {
      const own = d.firstElementChild.getBoundingClientRect(); // nur das oberste Element liegt neben den Kennzahlen
      const hit = [...this.host.parentElement.querySelectorAll('.metric')].some((m) => m.getBoundingClientRect().right + 8 > own.left);
      if (!hit) d.style.top = '12px';
      if (over()) d.classList.add('tight');
    }
    // Reicht der Platz trotzdem nicht, ist der Rest auch per Tastatur erreichbar
    if (d.children.length && over()) { d.tabIndex = 0; d.setAttribute('role', 'region'); d.setAttribute('aria-label', 'Tabelle und Konsole, scrollbar'); }
    else { d.removeAttribute('tabindex'); d.removeAttribute('role'); d.removeAttribute('aria-label'); }
  }

  measureDock() {
    this.measureMetrics();
    const narrow = this._narrowMq.matches;
    const ch = this._ctrlH = this.overlayControlHeight();
    this.placeDock(narrow, ch);
    this.dock.style.setProperty('--dock-bottom', `${ch ? Math.max(48, ch) : 8}px`);
    const hasDock = this.dock.children.length > 0;
    const dw = hasDock ? this.dock.offsetWidth : 0;
    const dh = hasDock ? this.dock.offsetHeight : 0;
    this.dockW = dw ? dw + 14 : 0;
    this.dockH = dh ? dh + 10 : 0;
    this.dockTop = dh ? this.dock.offsetTop : (this.h || 0);
  }

  reveal(object, visible, start, duration, fade) {
    object.visible = visible;
    const to = Number(visible);
    if (fade) object.revealTween = { from: object.alpha, to, start, duration };
    else { object.alpha = to; object.revealTween = null; }
  }

  updateReveal(object, now) {
    const tween = object.revealTween;
    if (!tween) return object.alpha;
    const p = this.motion.matches ? 1 : cubic((now - tween.start) / tween.duration);
    object.alpha = lerp(tween.from, tween.to, p);
    if (p === 1) object.revealTween = null;
    return object.alpha;
  }

  updateOctetSum() {
    const E = this.extra;
    const val = E.bits.reduce((a, b) => a + (b.on ? b.v : 0), 0);
    const bin = E.bits.map((b) => (b.on ? 1 : 0)).join('');
    const ok = E.target != null && val === E.target;
    E.sum.el.innerHTML = `<span class="bin">${bin}</span><span class="eq">=</span><span class="dec">${val}</span>${E.target != null ? `<span class="goal ${ok ? 'ok' : ''}">${ok ? '✓ geschafft' : 'Ziel: ' + E.target}</span>` : ''}`;
    E.sum.sz = null;
    if (ok && !E.wasOk && this.onGoal) this.onGoal();
    E.wasOk = ok;
    E.val = val;
    if (this.onReadout) this.onReadout({ DEZIMAL: String(val), 'BINÄR': bin });
  }

  setHover(device) {
    if (device === this.hoverDevice) return;
    this.hoverDevice?.name.el.classList.remove('hover');
    this.hoverDevice = device;
    device?.name.el.classList.add('hover');
  }
  hit(e, meshes = this.pickables) {
    if (!meshes?.length) return null;
    const r = this.canvas.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(p, this.camera);
    return this.ray.intersectObjects(meshes, false).find(({ object }) => {
      const d = object.userData.device;
      return !d || (d.visible && d.alpha > 0.4);
    });
  }
  /** Was ein Gerät im aktuellen Schritt weiß und tut: Adresse, Nachbarn, Tabelle, Rolle in den Flüssen. */
  inspect(id) {
    const d = this.dev[id], s = this.s || {};
    if (!d) return null;
    const label = (x) => this.dev[x]?.def.label || x;
    const sub = s.subs && s.subs[id] !== undefined ? s.subs[id] : d.def.sub;
    // Dieselbe Zeit wie die 3D-Anzeige: nur zeigen, was im Schritt bis jetzt passiert ist
    const t = this.staticFrame ? Infinity : (this.t || 0);
    const shown = (x) => !s.show || s.show.includes(x);
    const STATE = { blocked: 'blockiert', down: 'ausgefallen', errdis: 'gesperrt' };
    const links = (this.def.links || []).map((L, i) => [L, this.links[i]])
      .filter(([[a, b]]) => (a === id || b === id) && shown(a === id ? b : a))
      .map(([[a, b, o = {}], live]) => ({
        peer: label(a === id ? b : a),
        kind: o.kind || 'utp',
        note: [a === id ? o.pa : o.pb, o.lb, STATE[live?.state]].filter(Boolean).join(' · '),
      }));
    const tb = (s.tables || {})[id];
    const table = tb ? {
      title: tb.title,
      cols: tb.cols,
      rows: tb.rows.filter((r) => Array.isArray(r) || (r.at || 0) <= t).map((r) => (Array.isArray(r) ? r : r.c)),
      later: tb.rows.filter((r) => !Array.isArray(r) && (r.at || 0) > t).length,
    } : null;
    const clean = (x) => String(x || '').replace(/<[^>]*>/g, '');
    const flows = [];
    for (const f of (this.flows.length ? this.flows : (s.flows || []))) {
      const last = f.path.length - 1;
      const at = f.at ?? 0;
      const timed = Array.isArray(f.curves) && f.curves.length === last;
      // Arrival at path index k (k ≥ 1): the packet lands after its hop's run-up and flight
      const arrive = (k) => at + (k - 1) * f.hop + (f.antic || 0) + (f.curves[k - 1].flight || f.hop);
      f.path.forEach((node, i) => {
        if (node !== id) return;
        // Each visit of this device has its own time window (a path may pass a node twice)
        const inLbl = f.labels ? f.labels[Math.min(Math.max(i - 1, 0), f.labels.length - 1)] : f.label;
        const outLbl = f.labels ? f.labels[Math.min(i, f.labels.length - 1)] : f.label;
        let role, state, lbl;
        if (!timed) {
          const total = f.total ?? 0;
          role = f.drop && i === last ? 'verwirft' : i === 0 ? 'sendet' : i === last ? 'empfängt' : 'leitet weiter';
          state = t < at ? 'gleich' : t < at + total ? 'läuft' : 'fertig';
          lbl = i === 0 ? outLbl : inLbl;
        } else if (i === 0) {
          role = 'sendet'; lbl = outLbl;
          state = t < at ? 'gleich' : t < arrive(1) ? 'läuft' : 'fertig';
        } else if (i < last) {
          lbl = t < arrive(i) ? inLbl : outLbl;
          role = t < arrive(i) ? 'empfängt gleich' : 'leitet weiter';
          state = t < arrive(i) ? (t < at ? 'gleich' : 'läuft') : t < arrive(i + 1) ? 'läuft' : 'fertig';
        } else {
          const landed = t >= arrive(i);
          lbl = inLbl;
          role = !landed ? 'empfängt gleich' : f.drop ? 'verwirft' : 'empfängt';
          state = t < at ? 'gleich' : landed ? 'fertig' : 'läuft';
        }
        flows.push({ role, state, label: clean(lbl || f.kind || 'Paket'), from: label(f.path[0]), to: label(f.path[last]), kind: f.kind || 'data' });
      });
    }
    return { id, kind: d.def.kind, name: d.def.label || id, sub: String(sub || '').replace(/<[^>]*>/g, ''), links, table, flows, hi: !!d.hi, step: s.title || '' };
  }

  pick(e) {
    if (!this.extra?.interactive) {
      const dev = this.hit(e, this.hoverMeshes)?.object.userData.device;
      if (dev && dev.visible !== false) this.onDevice?.(this.inspect(dev.def.id));
      return;
    }
    const h = this.hit(e);
    if (!h) return;
    const b = this.extra.bits[h.object.userData.i];
    b.on = b.on ? 0 : 1;
    this.updateOctetSum();
  }
  toggleBit(i) { if (this.extra?.kind === 'octet' && this.extra.interactive) { const b = this.extra.bits[i]; b.on = b.on ? 0 : 1; this.updateOctetSum(); } }

  showRestFrame() {
    this._flowRemain = 0;
    this.flowStart = 0;
    this._paused = this.staticFrame = true;
    this.t = this.restAt;
  }

  replay() {
    this._paused = false;
    this._flowRemain = 0;
    if (this.s) this.step(this.s, true, true);
  }
  togglePause() {
    if (this.staticFrame) this.replay();
    else this.paused = !this.paused;
    return this.paused;
  }

  /* Position eines Pakets zur Flugzeit `elapsed`. Jeder Hop: Anlauf (antic) → Flug (Reiseprofil, Bogen) → Ruhe am Ziel.
     Liefert ein wiederverwendetes Objekt (keine Allokation pro Aufruf). */
  packetPosition(flow, elapsed, position) {
    const hs = this._hs;
    const i = Math.max(0, Math.min(Math.floor(elapsed / flow.hop), flow.curves.length - 1));
    const cv = flow.curves[i];
    const w = elapsed - i * flow.hop;
    const q = clamp01((w - (flow.antic || 0)) / (cv.flight || flow.hop));
    const u = cruise(q);
    cv.c.getPointAt(u, position);
    position.y += (cv.arc ?? 0.28) * 4 * u * (1 - u);
    hs.i = i; hs.u = u; hs.q = q; hs.w = w; hs.flying = q > 0 && q < 1;
    return hs;
  }

  /* ---------------- Frame ---------------- */
  frame() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (!this._active || !this.s || !this.w || !this.h || !this.fh) return;
    const now = performance.now();
    const waiting = this._paused ? this._flowRemain > 0 : now < this.flowStart;
    if (!this._paused && !waiting) this.t += dt * (this.speed || 1);
    let t = this.t;
    if (!this.staticFrame && this.cycle !== Infinity && t > this.cycle) { this.t = t = t % this.cycle; }
    const kc = 1 - Math.pow(0.001, dt);
    const reduced = this.motion.matches;
    const k = reduced ? 1 : kc;
    // Schrittuhr-Takt: Nachklänge (Stoß, Kabelwärme, Empfangs-Puls) laufen mit Tempo und Pause mit,
    // damit sie beim 2×-Tempo nicht hinter den Paketen herhängen und beim Pausieren stehen bleiben.
    const mdt = this._paused || waiting ? 0 : dt * (this.speed || 1);
    if (!reduced && !this._paused) this.at = (this.at || 0) + dt;
    const time = this.at || 0;

    this.updateCamera(now);
    this.clearRetiring(now);
    this.outlineMat.uniforms.uPx.value = (this.fh / this.camera.zoom) / this.h * 1.7;

    if (this.def?.type === 'net') {
      for (const d of Object.values(this.dev)) {
        const alpha = this.updateReveal(d, now), scale = (0.88 + 0.12 * alpha) * this.devK;
        d.g.visible = alpha > 0;
        this.fadeObject(d.g, alpha);
        d.g.scale.setScalar(scale);
        d.bump = Math.max(0, (d.bump || 0) - mdt * 4);
        d.g.position.y = (1 - alpha) * 0.35;
        if (!reduced && d.bump) d.g.scale.set(scale * (1 + 0.05 * d.bump), scale * (1 - 0.06 * d.bump), scale * (1 + 0.05 * d.bump));
        d.plateMat.color.lerp(d.plateColor, k);
        const pulse = d.hi && !reduced ? Math.sin(time * 3.2) : 0;
        d.ring.material.opacity = alpha * (d === this.hoverDevice ? 0.65 : d.hi ? 0.35 + 0.35 * pulse : 0);
        d.ring.scale.setScalar(1 + 0.04 * pulse);
        d.name.hidden = !d.visible || alpha < 0.15;
      }
      for (const l of this.links) l.heat = Math.max(0, l.heat - mdt * 1.8);
      /* Tusche-Tupfen dieses Frames: erst die verblassenden Spuren alter Pakete, dann die laufenden.
         Alles wird aus `lt` (Schrittuhr) abgeleitet – Pause friert ein, Tempo skaliert mit. */
      let ink = 0;
      const cap = reduced ? 0 : this.flows.length > 4 ? 12 : TRAIL_N;
      for (const r of this.inkRetired) {
        const mul = 1 - easeInQuad((now - r.now) / EXIT_MS);
        if (mul > 0) ink = this.inkTrail(r.f, r.f.lastLt, mul * 0.75, ink, cap);
      }
      for (const f of this.flows) {
        const lt = t - f.at;
        const dropAge = lt - f.landFinal, dropped = f.drop && dropAge >= 0;
        if (this.staticFrame || waiting || lt < 0 || lt >= f.total + 0.6 + (f.hold || 0) + (f.drop ? 0.4 : 0)) {
          f.g.visible = false;
          f.lastLt = -1; f.landedHop = -1;
          if (f.tag) f.tag.hidden = true;
          if (f.x) f.x.hidden = true;
          continue;
        }
        f.lastLt = lt;
        if (f.tag) f.tag.hidden = false;
        const hs = this.packetPosition(f, lt, f.g.position);
        const hopI = hs.i, cv = f.curves[hopI], u = hs.u;

        // Landung: genau einmal je Hop auslösen (Sekundärbewegung am Zielgerät)
        if (hs.q >= 1 && f.landedHop !== hopI && lt < f.total + 0.3) {
          f.landedHop = hopI;
          const dst = this.dev[f.path[Math.min(hopI + 1, f.path.length - 1)]];
          if (dst) { dst.bump = 1; dst.hitAge = 0; dst.hitCol = dropped ? COL_DROP : f.col; }
        }

        // Kabel-Welle: helle Front läuft mit dem Paket, Nachlauf dahinter
        if (cv.link && hs.flying) {
          cv.link.heat = 1;
          cv.link.uWave.value.set(cv.fwd ? u : 1 - u, 1, cv.fwd ? 1 : -1);
          cv.link.uWaveCol.value.copy(f.waveCol);
        }

        // Ausrichtung: Nase in Flugrichtung; das Umdrehen passiert im Anlauf (Ducken) am Knoten
        const prevYaw = hopI > 0 ? f.curves[hopI - 1].yaw : cv.yaw;
        f.g.rotation.y = reduced ? cv.yaw : prevYaw + angDelta(prevYaw, cv.yaw) * (f.antic > 0 ? smooth(hs.w / f.antic) : 1);
        f.g.rotation.x = reduced ? 0 : (hopI + u) * 2.2;   // Rollen um die Flugachse (nach YZX = lokales X)

        // Squash & Stretch: Ducken im Anlauf, Streckung längs der Bahn beim Tempo, Stauchen bei der Landung
        const born = easeOutCubic(lt / 0.22);
        const leave = easeInCubic((lt - f.total - (f.hold || 0)) / 0.5);
        let sx = 1, sy = 1, sz = 1;
        if (!reduced) {
          const crouch = f.antic > 0 ? Math.sin(Math.PI * clamp01(hs.w / f.antic)) : 0;
          const rest = hs.w - (f.antic + cv.flight);          // Ruhezeit am Zielknoten
          // 1 → 0 mit leichtem Nachfedern (easeOutBack schießt über, der Rest wird kurz wieder lang)
          const land = rest >= 0 ? 1 - easeOutBack(clamp01(rest / 0.22)) : 0;
          const vel = cruiseVel(hs.q);
          sx = 1 + 0.18 * vel + 0.10 * crouch + 0.12 * land;
          sy = 1 - 0.09 * vel - 0.20 * crouch - 0.22 * land;
          sz = 1 - 0.06 * vel + 0.08 * crouch + 0.10 * land;
        }
        // Verworfen: das Paket zerplatzt – es schrumpft schnell weg, während die Splitter wegfliegen
        const s0 = Math.max(0.001, (dropped ? 1 - easeInQuad(dropAge / 0.1) : 1 - leave) * born);
        f.g.scale.set(s0 * sx, s0 * sy, s0 * sz);
        f.g.visible = s0 > 0.004;

        if (!reduced) {
          ink = this.inkTrail(f, lt, 1, ink, cap);
          if (dropped) ink = this.inkBurst(f, dropAge, 1, ink);
        }
        if (f.x) f.x.hidden = !(f.drop && lt > f.landFinal - 0.1);
        if (f.labels && f.tag) { const lb = f.labels[Math.min(hopI, f.labels.length - 1)]; if (f.tag.el.innerHTML !== lb) { f.tag.el.innerHTML = lb; f.tag.sz = null; } }
        if (f.band) { f.band.visible = f.tagHop.includes(hopI) && lt < f.total; f.tag?.el.classList.toggle('tagged', f.band.visible); }
      }
      this.inkCommit(ink);
      // Empfangs-Puls: Ring läuft nach jeder Landung einmal aus dem Gerät heraus
      for (const d of this.devList) {
        if (!d.pulse) continue;
        d.hitAge += mdt;
        const a = reduced || d.hitAge > 0.55 ? 0 : (1 - d.hitAge / 0.55) ** 2 * 0.55 * (d.alpha ?? 1);
        d.pulse.visible = a > 0.01;
        if (!d.pulse.visible) continue;
        d.pulse.material.opacity = a;
        d.pulse.material.color.copy(d.hitCol);
        d.pulse.scale.setScalar(0.62 + easeOutCubic(d.hitAge / 0.55) * 0.75);
      }
      for (const l of this.links) {
        const alpha = this.updateReveal(l, now);
        if (l.late) {
          const want = this.staticFrame || t >= l.late.at ? l.late.to : l.late.from;
          if (want !== l.state) this.setLinkState(l, want);
        }
        l.mesh.visible = alpha > 0;
        this.fadeObject(l.mesh, alpha);
        const st = l.state;
        const col = st === 'hot' ? C.rust : st === 'root' ? C.green : st === 'blocked' ? (l.hasRoles ? '#b3b3b5' : '#e5534b') : st === 'down' || st === 'errdis' ? '#c7c7c9' : st === 'trunk' ? C.violet : l.base;
        l.color.lerp(this._col.set(col), k);
        // Grundfarbe wärmt nur leicht an; die eigentliche Front macht die Welle im Shader
        l.mat.color.copy(l.color).lerp(COL_RUST, l.heat * 0.28);
        l.uWave.value.y = reduced ? 0 : smooth(l.heat) * alpha;
        l.level = lerp(l.level, DIM_STATES.has(st) ? 0.35 : 1, k);
        l.mat.opacity = alpha * l.level;
        l.outline.visible = l.level > 0.96;
        if (st === 'hot' && !reduced) l.mat.color.lerp(COL_HOT, 0.5 + 0.5 * Math.sin(time * 4));
        for (const label of [l.ta, l.tb, l.tl, l.tx]) if (label) label.waiting = alpha < 0.15;
      }
      for (const d of Object.values(this.dev)) if (d.waves) d.waves.forEach((w, i) => { w.material.opacity = d.alpha * (reduced ? 0.55 : 0.25 + 0.75 * Math.max(0, Math.sin(time * 3 - i * 0.9))); });
      if (this.parcel) {
        this.parcel.g.rotation.y = time * 0.5;
        this.parcel.g.position.y = this.parcel.dev.top + 0.9 + Math.sin(time * 1.6) * 0.06;
        const last = this.parcel.g.children[this.parcel.g.children.length - 1];
        if (this.parcel.p.unwrap) {
          const ch = this.parcel.g.children, n = ch.length;
          for (let i = n - 1; i >= 1; i--) { const k0 = 0.6 + (n - 1 - i) * 0.9; ch[i].scale.setScalar(Math.max(0.001, 1 - ease(clamp01((t - k0) / 0.6)))); }
        } else if (this.parcel.p.grow !== false && this.parcel.g.children.length > 1) last.scale.setScalar(ease(clamp01(t / 0.7)) * 0.999 + 0.001);
      }
    }

    if (this.extra?.kind === 'octet') {
      const E = this.extra;
      if (E.seq) {
        let changed = false;
        E.bits.forEach((b, i) => { const on = t > 0.5 + i * 0.7 ? b.want : 0; if (b.on !== on) { b.on = on; changed = true; } b.scan = t > 0.5 + i * 0.7 && t < 0.5 + (i + 1) * 0.7; });
        if (changed) this.updateOctetSum();
      } else E.bits.forEach((b) => { b.scan = false; });
      for (const b of E.bits) {
        const h = b.on ? 1.15 : 0.22;
        b.h = lerp(b.h, h, k);
        b.blk.scale.y = b.h;
        b.mat.color.lerp(b.on ? COL_BIT_ON : COL_OFF, k);
        b.plate.color.lerp(this._col.set(b.scan ? '#f6cfa8' : b.hiCol ? C.plateHi : C.plate), k);
        const bt = b.on ? '1' : '0';
        if (b.bitTag.el.textContent !== bt) b.bitTag.el.textContent = bt;
        b.bitTag.el.classList.toggle('on', !!b.on);
        b.valTag.el.classList.toggle('on', !!b.on);
      }
    }
    if (this.extra?.kind === 'addr' && this.extra.s) {
      const E = this.extra;
      const ip = E.ips[E.ips.length > 1 && t > 1.6 ? 1 : 0];
      const oct = ip.split('.').map(Number);
      const bits = oct.map((v) => v.toString(2).padStart(8, '0')).join('');
      E.octTags.forEach((tg, o) => { const v = String(oct[o]); if (tg.el.textContent !== v) { tg.el.textContent = v; tg.sz = null; } });
      E.bits.forEach((B, i) => {
        const on = bits[i] === '1';
        B.h = lerp(B.h, on ? 0.85 : 0.18, k);
        B.b.scale.y = B.h;
        const net = E.prefix != null && i < E.prefix;
        const col = E.prefix == null ? (on ? '#a6d38b' : C.off) : net ? (on ? '#7fb2ea' : '#cfe0f3') : (on ? '#f2a66b' : '#f8dcc4');
        B.mat.color.lerp(this._col.set(col), k);
      });
    }
    if (this.extra?.kind === 'subnet') {
      for (const b of this.extra.blocks) b.g.scale.y = lerp(b.g.scale.y, 1, k * 0.8);
      if (this.extra.marker) { this.extra.marker.position.y = 1.6 + Math.sin(time * 3) * 0.08; this.extra.marker.rotation.y = time; }
    }

    this.renderer.render(this.scene, this.camera);

    // Overlays projizieren, im sichtbaren Bereich halten
    const v = this._v;
    const narrow = this._narrowMq.matches;
    const topSafe = this._mHeight ? this._mTop + this._mHeight + 6 : 8;
    const baseBot = this.h - (this._ctrlH || 10);
    const botSafe = narrow && this.dockH ? Math.min(baseBot, this.dockTop - 6) : baseBot;
    const leftSafe = 6;
    const rightSafe = Math.max(leftSafe + 80, this.w - 6 - (narrow ? 0 : this.dockW));
    const bounds = { left: leftSafe, right: rightSafe, top: topSafe, bottom: botSafe };
    const placed = [];
    for (const tg of this.tags) {
      const vis = !tg.hidden && !tg.waiting && (!tg.delay || t >= tg.delay);
      if (tg._vis !== vis) { tg._vis = vis; tg.el.classList.toggle('shown', vis); }
      if (!vis) continue;
      if (tg.rows) for (const [tr, at] of tg.rows) tr.classList.toggle('in', t >= at);
      if (tg.fixed) continue;
      v.copy(typeof tg.pos === 'function' ? tg.pos(this._v2) : tg.pos).project(this.camera);
      let x = (v.x + 1) / 2 * this.w + tg.dx, y = (1 - v.y) / 2 * this.h + tg.dy;
      if (!tg.sz || (!tg.sz[0] && !tg.sz[1])) tg.sz = [tg.el.offsetWidth, tg.el.offsetHeight];
      const [tw, th] = tg.sz;
      if (tg.below != null) y += th / 2 + tg.below;
      placed.push({ tg, x, y, tw, th });
    }
    if (this.def?.type === 'net') this.dockNames(placed, this.deviceRects(), bounds);
    this.settleSmallTags(placed, bounds);
    for (const P of placed) {
      const minX = leftSafe + P.tw / 2, maxX = Math.max(minX, rightSafe - P.tw / 2);
      const minY = topSafe + P.th / 2, maxY = Math.max(minY, botSafe - P.th / 2);
      const x = Math.min(Math.max(P.x, minX), maxX);
      const y = Math.min(Math.max(P.y, minY), maxY);
      P.tg.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }

  /* Geräte-Labels auseinanderschieben, wenn sie sich (je nach Kamerawinkel) überdecken.
     Nur Labels mit Anker unter dem Gerät werden bewegt, Paket- und Hinweis-Tags bleiben, wo sie sind. */
  deviceRects() {
    const out = [], kx = this.devK, kz = this.devK * 0.8;
    if (!this.dev || this.def?.type !== 'net') return out;
    const v = this._v;
    for (const d of Object.values(this.dev)) {
      if (d.visible === false) continue;
      const { x, z } = d.g.position;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [dx, dy, dz] of [[-kx, 0, -kz], [kx, 0, kz], [-kx, 0, kz], [kx, 0, -kz], [0, d.top, 0]]) {
        v.set(x + dx, dy, z + dz).project(this.camera);
        const sx = (v.x + 1) / 2 * this.w, sy = (1 - v.y) / 2 * this.h;
        x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
      }
      out.push({ dev: d, x: (x0 + x1) / 2, y: (y0 + y1) / 2, tw: x1 - x0, th: y1 - y0 });
    }
    return out;
  }
  /* Kleine ruhende Schilder (Ports, STP-Rollen, Kabelnamen, Hinweise) weichen Gerätenamen und einander aus.
     Sie rutschen dabei am eigenen Kabel entlang, damit klar bleibt, wozu sie gehören. */
  settleSmallTags(placed, bounds) {
    if (this.def?.type !== 'net') return;
    const rank = (P) => (P.tg.below != null || /\bzone\b/.test(P.tg.el.className) ? 0 : /\b(role|xport)\b/.test(P.tg.el.className) ? 1 : /\bport\b/.test(P.tg.el.className) ? 2 : /\blnk\b/.test(P.tg.el.className) ? 3 : /\bnote\b/.test(P.tg.el.className) ? 4 : 9);
    const list = placed.map((P) => [rank(P), P]).filter(([k]) => k < 9).sort((a, b) => a[0] - b[0]);
    const done = [];
    for (const [k, P] of list) {
      if (k > 0) {
        const hits = (x, y) => done.reduce((sum, O) => {
          const ox = (P.tw + O.tw) / 2 + 2 - Math.abs(x - O.x), oy = (P.th + O.th) / 2 + 2 - Math.abs(y - O.y);
          return ox > 0 && oy > 0 ? sum + ox * oy : sum;
        }, 0);
        // Am Rand wird später ohnehin eingerückt, also gleich mit der eingerückten Lage rechnen
        const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), Math.max(lo, hi));
        P.x = clamp(P.x, bounds.left + P.tw / 2, bounds.right - P.tw / 2);
        P.y = clamp(P.y, bounds.top + P.th / 2, bounds.bottom - P.th / 2);
        let best = hits(P.x, P.y);
        if (best && P.tg.slide) {
          // Erst entlang des eigenen Kabels rutschen, in der Nähe des eigenen Endes beginnend
          const [from, to] = P.tg.slide, v = this._v, x0 = P.x, y0 = P.y;
          const spots = [];
          for (let f = 0.16; f <= 0.6; f += 0.04) {
            v.copy(from).lerp(to, f).setY(0.12).project(this.camera);
            const x = (v.x + 1) / 2 * this.w, y = (1 - v.y) / 2 * this.h;
            spots.push([Math.hypot(x - x0, y - y0), x, y]);
          }
          for (const [, x, y] of spots.sort((a, b) => a[0] - b[0])) {
            if (!best) break;
            const h = hits(x, y);
            if (h < best) { best = h; P.x = x; P.y = y; }
          }
        }
        const x0 = P.x, y0 = P.y;
        for (const d of k === 4 ? [8, 16, 26, 38, 52, 68] : [6, 12, 20]) {
          if (!best) break;
          for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
            const x = x0 + dx * d, y = y0 + dy * d;
            if (x - P.tw / 2 < bounds.left || x + P.tw / 2 > bounds.right || y - P.th / 2 < bounds.top || y + P.th / 2 > bounds.bottom) continue;
            const h = hits(x, y);
            if (h < best) { best = h; P.x = x; P.y = y; }
          }
        }
      }
      done.push(P);
    }
  }
  /* Namen werden nicht weggeschoben, sondern sitzen immer direkt am eigenen Gerät (unten, oben oder seitlich).
     Für jedes Gerät gewinnt der Platz, der andere Namen und fremde Geräte am wenigsten verdeckt. */
  dockNames(placed, rects, bounds) {
    const own = new Map(rects.map((O) => [O.dev, O]));
    const names = placed.filter((P) => P.tg.below != null && own.has(P.tg.dev));
    const over = (x, y, P, ox, oy, O, pad) => {
      const a = (P.tw + O.tw) / 2 + pad - Math.abs(x - ox), b = (P.th + O.th) / 2 + pad - Math.abs(y - oy);
      return a > 0 && b > 0 ? a * b : 0;
    };
    const zoneTags = placed.filter((P) => /\bzone\b/.test(P.tg.el.className));
    const slots = new Map();
    for (const P of names) {
      const O = own.get(P.tg.dev), dn = O.y + (O.th + P.th) / 2 + 2, up = O.y - (O.th + P.th) / 2 - 2;
      const sx = (O.tw + P.tw) / 2 + 2, sh = (P.tw - O.tw) / 2, list = [];
      const add = (key, x, y, cost) => {
        // seitlich darf ein Name einrücken, senkrecht nicht: sonst läge er auf dem eigenen Gerät
        const cx = Math.min(Math.max(x, bounds.left + P.tw / 2), Math.max(bounds.left + P.tw / 2, bounds.right - P.tw / 2));
        const cy = Math.min(Math.max(y, bounds.top + P.th / 2), Math.max(bounds.top + P.th / 2, bounds.bottom - P.th / 2));
        list.push({ key, x: cx, y: cy, cost: cost + over(cx, cy, P, O.x, O.y, O, 0) * 1.5 - (P.tg.slot === key ? 60 : 0) });
      };
      add('dn', O.x, dn, 0); add('dl', O.x - sh, dn, 40); add('dr', O.x + sh, dn, 40);
      add('up', O.x, up, 160); add('ul', O.x - sh, up, 190); add('ur', O.x + sh, up, 190);
      add('l', O.x - sx, O.y, 220); add('r', O.x + sx, O.y, 220);
      for (const S of list) for (const F of rects) if (F !== O) S.cost += over(S.x, S.y, P, F.x, F.y, F, 0) * 1.2;
      for (const S of list) for (const Z of zoneTags) S.cost += over(S.x, S.y, P, Z.x, Z.y, Z, 0) * 1.5;
      slots.set(P, list);
      const b = list.reduce((m, S) => (S.cost < m.cost ? S : m));
      P.x = b.x; P.y = b.y; P.pick = b.key;
    }
    for (let it = 0; it < 5; it++) {
      let moved = false;
      for (const P of names) {
        let best = null, bc = Infinity;
        for (const S of slots.get(P)) {
          let c = S.cost;
          for (const Q of names) if (Q !== P) c += over(S.x, S.y, P, Q.x, Q.y, Q, 2) * 3;
          if (c < bc - 1e-6) { bc = c; best = S; }
        }
        if (best.key !== P.pick) { P.x = best.x; P.y = best.y; P.pick = best.key; moved = true; }
      }
      if (!moved) break;
    }
    for (const P of names) P.tg.slot = P.pick;
  }
}
