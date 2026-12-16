/* Animación del hero de Weaves Security: servidor isométrico, radar y amenazas.
   Versión ligera: sin enjambre de partículas. Órbitas = 3 cintas de 5 hilos con
   alpha por profundidad, halo frontal y paquetes de datos que las recorren.
   Requiere GSAP 3 (/js/gsap.min.js). Respeta prefers-reduced-motion. */
(function () {
  'use strict';
  const cvs = document.getElementById('fx');
  if (!cvs || !window.gsap) return;
  const ctx = cvs.getContext('2d');
  const TAU = Math.PI * 2;
  let W = 0, H = 0, CX = 0, CY = 0, R = 0;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const S = {
    build: 0, scale: 1,
    scan: 0, bob: 0, rotY: 0, phase: 0,
    tiltX: 0, tiltY: 0,
    flash: 0, alert: 0
  };
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = cvs.clientWidth; H = cvs.clientHeight;
    if (!W || !H) return;
    cvs.width = W * dpr; cvs.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener('resize', resize);
  // Halo suave reutilizable (para LEDs): sprite radial de 32 px
  function makeGlow(rgb) {
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const g = c.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, 'rgba(' + rgb + ',1)');
    gr.addColorStop(.35, 'rgba(' + rgb + ',.45)');
    gr.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
    return c;
  }
  const GLOW = { teal: makeGlow('46,230,196'), red: makeGlow('255,77,109') };
  // Cono del barrido de radar: se genera una vez y se rota al dibujar
  const radar = document.createElement('canvas');
  radar.width = radar.height = 512;
  const radarCtx = radar.getContext('2d');
  let radarReady = false;
  if (radarCtx.createConicGradient) {
    const gradient = radarCtx.createConicGradient(0, 256, 256);
    gradient.addColorStop(0, 'rgba(46,230,196,0)');
    gradient.addColorStop(.11, 'rgba(46,230,196,.13)');
    gradient.addColorStop(.111, 'rgba(46,230,196,0)');
    radarCtx.fillStyle = gradient;
    radarCtx.beginPath(); radarCtx.arc(256, 256, 256, 0, TAU); radarCtx.fill();
    radarReady = true;
  }
  // Servidor isométrico
  const UNITS = 4;
  const leds = Array.from({ length: UNITS * 5 }, () => ({ ph: Math.random() * TAU, sp: 2 + Math.random() * 6 }));
  // Órbitas tejidas: 3 cintas (una por plano) de varios hilos finos casi paralelos.
  // Cada hilo se dibuja por tramos cortos con alpha según profundidad: sin cortes ni bordes duros.
  const BANDS = 3, THREADS = 5, OPT = 140, SEG = 7; // SEG = puntos por tramo
  const orbits = [];
  for (let b = 0; b < BANDS; b++) {
    const inc = 1.12 + (Math.random() - .5) * .1;
    const node = b * TAU / 3;
    const ph = Math.random() * TAU;
    for (let k = 0; k < THREADS; k++) {
      const off = (k - (THREADS - 1) / 2) / (THREADS - 1); // -0.5 .. 0.5
      orbits.push({
        inc: inc + off * .05,           // los hilos se separan y cruzan ligeramente: efecto tejido
        node: node + off * .04,
        rOff: off * .035,
        a: .035 + Math.random() * .03,  // ondulación suave (antes llegaba a .16 y se veía torcido)
        ph: ph + off * 1.6,
        alpha: .22 + (1 - Math.abs(off) * 1.4) * .22, // el centro de la cinta brilla más
        teal: k !== 0,
        pulse: { sp: .05 + Math.random() * .04, ph: Math.random() } // paquete de datos que recorre el hilo
      });
    }
  }
  const ORBITS = orbits.length;
  const orbPts = new Float32Array(ORBITS * (OPT + 1) * 3);
  function drawServer(time) {
    const b = S.build; if (b <= 0) return;
    const w = R * .42, d = R * .30, uh = R * .15, h = uh * UNITS;
    const ex = [Math.cos(Math.PI / 6) * w, Math.sin(Math.PI / 6) * w];
    const ey = [-Math.cos(Math.PI / 6) * d, Math.sin(Math.PI / 6) * d];
    const totalH = (w + d) * .5 + h;
    const Ax = CX - (w - d) * .433, Ay = CY - totalH / 2 + S.bob;
    const P = (fx, fy, down) => [Ax + ex[0] * fx + ey[0] * fy, Ay + ex[1] * fx + ey[1] * fy + down];
    const hb = h * b;
    const topOff = h - hb;
    const T = (fx, fy) => P(fx, fy, topOff);
    const poly = (pts, fill, stroke) => {
      ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      // Halo barato: trazo ancho translúcido + arista nítida (sin shadowBlur)
      ctx.strokeStyle = 'rgba(46,230,196,' + (.15 + S.flash * .12) + ')';
      ctx.lineWidth = 8; ctx.stroke();
      ctx.lineWidth = 1.2; ctx.strokeStyle = stroke; ctx.stroke();
    };
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = Math.min(1, b * 1.5);
    ctx.lineWidth = 1.2;
    ctx.lineJoin = 'round';
    const edge = 'rgba(46,230,196,' + (.75 + S.flash * .25) + ')';
    // caras: frontal, lateral y superior
    poly([T(0, 1), T(1, 1), P(1, 1, h), P(0, 1, h)], '#0a1f2b', edge);
    poly([T(1, 1), T(1, 0), P(1, 0, h), P(1, 1, h)], '#071822', edge);
    poly([T(0, 0), T(1, 0), T(1, 1), T(0, 1)], '#0e2a38', edge);
    // separadores de unidades + LEDs + bahías
    for (let u = 1; u <= UNITS; u++) {
      const y = h - uh * u;
      if (y < topOff - .5) break;
      if (u < UNITS || y > topOff + .5) {
        ctx.strokeStyle = 'rgba(46,230,196,.35)';
        ctx.beginPath(); let p = P(0, 1, y); ctx.moveTo(p[0], p[1]); p = P(1, 1, y); ctx.lineTo(p[0], p[1]); p = P(1, 0, y); ctx.lineTo(p[0], p[1]); ctx.stroke();
      }
      const mid = y + uh * .5;
      for (let k = 0; k < 5; k++) {
        const L = leds[(u - 1) * 5 + k];
        const on = Math.sin(time * L.sp + L.ph) > -.2;
        const red = S.alert > .05 && k === 0;
        const p = P(.1 + k * .06, 1, mid);
        ctx.fillStyle = red ? 'rgba(255,77,109,' + (.4 + S.alert * .6) + ')' : on ? '#2ee6c4' : 'rgba(46,230,196,.2)';
        if (on || red) {
          ctx.globalAlpha = Math.min(1, b * 1.5) * .5;
          ctx.drawImage(red ? GLOW.red : GLOW.teal, p[0] - 7, p[1] - 7, 14, 14);
          ctx.globalAlpha = Math.min(1, b * 1.5);
        }
        ctx.fillRect(p[0] - 1.5, p[1] - 1.5, 3, 3);
      }
      ctx.strokeStyle = 'rgba(223,243,247,.18)';
      for (let k = 0; k < 4; k++) {
        const a = P(.5 + k * .11, 1, mid - uh * .2), c = P(.5 + k * .11, 1, mid + uh * .2);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); ctx.stroke();
      }
      for (let k = 0; k < 3; k++) {
        const a = P(1, .25 + k * .2, mid), c = P(1, .35 + k * .2, mid);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); ctx.stroke();
      }
    }
    ctx.restore();
  }
  // Amenazas: cometas rojos que llegan desde fuera, impactan en el anillo y se disuelven
  const threats = [], ripples = [], sparks = [];
  function spawnThreat() {
    const th = { ang: Math.random() * TAU, d: Math.max(W, H) * .75 };
    threats.push(th);
    gsap.to(th, {
      d: () => R * 1.08, duration: gsap.utils.random(1.6, 3), ease: 'power1.in',
      onComplete() { impact(th); threats.splice(threats.indexOf(th), 1); }
    });
    gsap.delayedCall(gsap.utils.random(.35, 1.3), spawnThreat);
  }
  function impact(th) {
    const x = CX + Math.cos(th.ang) * th.d, y = CY + Math.sin(th.ang) * th.d;
    const rp = { x: x, y: y, r: 0, a: 1 }; ripples.push(rp);
    gsap.to(rp, { r: 60, a: 0, duration: .9, ease: 'power2.out', onComplete: () => ripples.splice(ripples.indexOf(rp), 1) });
    for (let i = 0; i < 12; i++) {
      const a = th.ang + gsap.utils.random(-1.1, 1.1), dist = gsap.utils.random(20, 90);
      const sp = { x: x, y: y, a: .7 }; sparks.push(sp);
      gsap.to(sp, {
        x: x + Math.cos(a) * dist, y: y + Math.sin(a) * dist, a: 0, duration: gsap.utils.random(.5, 1),
        ease: 'power3.out', onComplete: () => sparks.splice(sparks.indexOf(sp), 1)
      });
    }
    gsap.fromTo(S, { flash: 1 }, { flash: 0, duration: 1.1, ease: 'power2.out', overwrite: 'auto' });
    gsap.fromTo(S, { alert: 1 }, { alert: 0, duration: .6, ease: 'power1.out' });
  }
  // Render
  function render(time) {
    if (!W || !H) return;
    R = Math.min(W, H) * .34 * S.scale;
    CX = W * .5 + S.tiltY * R * .12; CY = H * .5 + S.tiltX * R * .12;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);
    // Barrido de radar (cono cacheado) + anillos
    if (radarReady) {
      const size = R * 3;
      ctx.save(); ctx.translate(CX, CY); ctx.rotate(S.scan - .7);
      ctx.drawImage(radar, -size / 2, -size / 2, size, size);
      ctx.restore();
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(46,230,196,' + (.06 + S.flash * .45) + ')';
    ctx.beginPath(); ctx.arc(CX, CY, R * 1.08, 0, TAU); ctx.stroke();
    ctx.setLineDash([2, 8]); ctx.strokeStyle = 'rgba(46,230,196,.12)';
    ctx.beginPath(); ctx.arc(CX, CY, R * 1.35, S.scan * .3, S.scan * .3 + TAU); ctx.stroke(); ctx.setLineDash([]);
    // Órbitas tejidas: proyección barata (9 polilíneas) y dos capas, detrás y delante del servidor
    const ogx = .35 + S.tiltX, ogy = S.rotY + S.tiltY;
    const ocgx = Math.cos(ogx), osgx = Math.sin(ogx), ocgy = Math.cos(ogy), osgy = Math.sin(ogy);
    let oi = 0;
    for (let k = 0; k < ORBITS; k++) {
      const o = orbits[k];
      const ci = Math.cos(o.inc), sn = Math.sin(o.inc), cn = Math.cos(o.node), snn = Math.sin(o.node);
      for (let j = 0; j <= OPT; j++) {
        const t = j / OPT * TAU;
        const r = 1.08 + o.rOff + o.a * Math.sin(3 * t + o.ph + S.phase);
        const x = r * Math.cos(t), y = o.a * .8 * Math.sin(2 * t + o.ph - S.phase), z = r * Math.sin(t);
        const y1 = y * ci - z * sn, z1 = y * sn + z * ci;
        const x2 = x * cn + z1 * snn, z2 = -x * snn + z1 * cn;
        const x3 = x2 * ocgy + z2 * osgy, z3 = -x2 * osgy + z2 * ocgy;
        const y4 = y1 * ocgx - z3 * osgx, z4 = y1 * osgx + z3 * ocgx;
        const f = 3 / (3 + z4);
        orbPts[oi++] = CX + x3 * f * R; orbPts[oi++] = CY + y4 * f * R; orbPts[oi++] = z4;
      }
    }
    const pulseT = (typeof time === 'number' ? time : 0);
    const drawOrbits = back => {
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (let k = 0; k < ORBITS; k++) {
        const o = orbits[k];
        const rgb = o.teal ? '46,230,196' : '223,243,247';
        const base = k * (OPT + 1) * 3;
        // Tramos cortos que comparten extremos: el hilo es continuo aunque cruce detrás/delante
        for (let j = 0; j < OPT; j += SEG) {
          const end = Math.min(j + SEG, OPT);
          const zm = orbPts[base + ((j + end) >> 1) * 3 + 2];
          if ((zm > 0) !== back) continue;
          // profundidad: lo de atrás se funde, lo de delante brilla
          const depth = Math.max(0, Math.min(1, .5 - zm * .55));
          const a = o.alpha * (.25 + depth * .9) * (1 + S.flash * .5);
          ctx.beginPath();
          ctx.moveTo(orbPts[base + j * 3], orbPts[base + j * 3 + 1]);
          for (let i = j + 1; i <= end; i++) ctx.lineTo(orbPts[base + i * 3], orbPts[base + i * 3 + 1]);
          if (!back && o.teal) {               // halo solo en la parte frontal
            ctx.strokeStyle = 'rgba(' + rgb + ',' + (a * .18) + ')';
            ctx.lineWidth = 4; ctx.stroke();
          }
          ctx.strokeStyle = 'rgba(' + rgb + ',' + a + ')';
          ctx.lineWidth = .6 + depth * .6;
          ctx.stroke();
        }
        // Paquete de datos que viaja por el hilo
        if (o.teal) {
          const u = ((pulseT * o.pulse.sp + o.pulse.ph) % 1 + 1) % 1;
          const i = Math.floor(u * OPT), p0 = base + i * 3, z = orbPts[p0 + 2];
          if ((z > 0) === back) {
            const depth = Math.max(0, Math.min(1, .5 - z * .55));
            ctx.globalAlpha = .35 + depth * .55;
            const s = 6 + depth * 6;
            ctx.drawImage(GLOW.teal, orbPts[p0] - s / 2, orbPts[p0 + 1] - s / 2, s, s);
            ctx.globalAlpha = 1;
          }
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    };
    drawOrbits(true);
    drawServer(time);
    drawOrbits(false);
    // Amenazas
    ctx.globalCompositeOperation = 'lighter';
    for (const th of threats) {
      const x = CX + Math.cos(th.ang) * th.d, y = CY + Math.sin(th.ang) * th.d;
      const tx = CX + Math.cos(th.ang) * (th.d + 70), ty = CY + Math.sin(th.ang) * (th.d + 70);
      const g = ctx.createLinearGradient(tx, ty, x, y);
      g.addColorStop(0, 'rgba(255,77,109,0)'); g.addColorStop(1, 'rgba(255,77,109,.9)');
      ctx.strokeStyle = g; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(x, y); ctx.stroke();
      ctx.fillStyle = '#ff4d6d'; ctx.fillRect(x - 2, y - 2, 4, 4);
    }
    for (const rp of ripples) {
      ctx.strokeStyle = 'rgba(46,230,196,' + rp.a + ')'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(rp.x, rp.y, rp.r, 0, TAU); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,77,109,' + (rp.a * .6) + ')';
      ctx.beginPath(); ctx.arc(rp.x, rp.y, rp.r * .45, 0, TAU); ctx.stroke();
    }
    for (const sp of sparks) {
      ctx.globalAlpha = sp.a; ctx.fillStyle = '#2ee6c4';
      ctx.fillRect(sp.x - 1.5, sp.y - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;
  }
  if (reduce) {
    S.build = 1;
    resize(); render(3240);
    window.addEventListener('resize', () => { render(3240); });
    return;
  }
  gsap.timeline()
    .to(S, { build: 1, duration: 1.4, ease: 'power3.out' })
    .add(() => { spawnThreat(); }, 2.4);
  gsap.to(S, { scan: TAU, duration: 6, repeat: -1, ease: 'none' });
  gsap.to(S, { rotY: TAU, duration: 36, repeat: -1, ease: 'none' });
  gsap.to(S, { phase: TAU, duration: 12, repeat: -1, ease: 'none' });
  gsap.to(S, { bob: -8, duration: 3, repeat: -1, yoyo: true, ease: 'sine.inOut' });
  const qx = gsap.quickTo(S, 'tiltX', { duration: 1.2, ease: 'power3' });
  const qy = gsap.quickTo(S, 'tiltY', { duration: 1.2, ease: 'power3' });
  window.addEventListener('pointermove', e => {
    qy((e.clientX / window.innerWidth - .5) * .6);
    qx((e.clientY / window.innerHeight - .5) * .4);
  });
  // GSAP sigue avanzando fuera de pantalla; solo se suspende el dibujo
  let visible = true, drawing = false;
  function syncDrawing() {
    const shouldDraw = visible && !document.hidden;
    if (shouldDraw === drawing) return;
    drawing = shouldDraw;
    if (drawing) { gsap.ticker.add(render); render(gsap.ticker.time); }
    else gsap.ticker.remove(render);
  }
  document.addEventListener('visibilitychange', syncDrawing);
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      visible = entries[0].isIntersecting;
      syncDrawing();
    });
    observer.observe(cvs);
  }
  syncDrawing();
})();
