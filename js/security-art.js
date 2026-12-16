/* Animación del hero de Weaves Security: servidor tejido, órbitas y amenazas.
   Adaptada de la maqueta "weaves-cyber-server" (solo la animación: sin textos ni HUD).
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
    reveal: 0, spread: 1, build: 0,
    morph: 0, scale: 1,
    rotY: 0, phase: 0, scan: 0, bob: 0,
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

  // Hebras: 3 órbitas tejidas (tipo giroscopio)
  const STRANDS = 66, PTS = 300;
  const strands = Array.from({ length: STRANDS }, (_, i) => {
    const g = i % 3;
    return {
      inc0: 1.15 + (Math.random() - .5) * .12,
      node0: g * TAU / 3 + (Math.random() - .5) * .15,
      inc1: Math.acos(1 - 2 * Math.random()),
      node1: Math.random() * TAU,
      a: (Math.random() - .5) * .14, ph: Math.random() * TAU,
      w: .5 + Math.random() * .7, teal: Math.random() < .14, k: Math.random()
    };
  });
  const proj = new Float32Array(STRANDS * PTS * 4);

  // Partículas suaves con sprite de degradado radial
  const SOFT = { alpha: .55, size: 2.2, grow: 1.6 };
  function makeSprite(rgb) {
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const g = c.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, 'rgba(' + rgb + ',1)');
    gr.addColorStop(.35, 'rgba(' + rgb + ',.45)');
    gr.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
    return c;
  }
  const SPR = { teal: makeSprite('46,230,196'), white: makeSprite('223,243,247') };

  // Servidor isométrico
  const UNITS = 4;
  const leds = Array.from({ length: UNITS * 5 }, () => ({ ph: Math.random() * TAU, sp: 2 + Math.random() * 6 }));

  function drawServer(time) {
    const b = S.build; if (b <= 0) return;
    const w = R * .42, d = R * .30, uh = R * .15, h = uh * UNITS;
    const ex = [Math.cos(Math.PI / 6) * w, Math.sin(Math.PI / 6) * w];
    const ey = [-Math.cos(Math.PI / 6) * d, Math.sin(Math.PI / 6) * d];
    const totalH = (w + d) * .5 + h;
    const Ax = CX - (w - d) * .433, Ay = CY - totalH / 2 + S.bob;
    const P = (fx, fy, down) => [Ax + ex[0] * fx + ey[0] * fy, Ay + ex[1] * fx + ey[1] * fy + down];
    const hb = h * b;
    const poly = (pts, fill, stroke) => {
      ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath();
      ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = stroke; ctx.stroke();
    };
    const topOff = h - hb;
    const T = (fx, fy) => P(fx, fy, topOff);
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = Math.min(1, b * 1.5);
    ctx.lineWidth = 1.2;
    ctx.shadowColor = '#2ee6c4'; ctx.shadowBlur = 12 + S.flash * 18;
    const edge = 'rgba(46,230,196,' + (.75 + S.flash * .25) + ')';
    poly([T(0, 1), T(1, 1), P(1, 1, h), P(0, 1, h)], '#0a1f2b', edge);
    poly([T(1, 1), T(1, 0), P(1, 0, h), P(1, 1, h)], '#071822', edge);
    poly([T(0, 0), T(1, 0), T(1, 1), T(0, 1)], '#0e2a38', edge);
    ctx.shadowBlur = 0;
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
        ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = on || red ? 8 : 0;
        ctx.fillRect(p[0] - 1.5, p[1] - 1.5, 3, 3);
      }
      ctx.shadowBlur = 0;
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

  // Amenazas, impactos y chispas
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
    for (let i = 0; i < 14; i++) {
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
    CX = W * .5; CY = H * .5;

    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);

    if (ctx.createConicGradient) {
      const g = ctx.createConicGradient(S.scan - .7, CX, CY);
      g.addColorStop(0, 'rgba(46,230,196,0)'); g.addColorStop(.11, 'rgba(46,230,196,.10)'); g.addColorStop(.111, 'rgba(46,230,196,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(CX, CY, R * 1.5, 0, TAU); ctx.fill();
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(46,230,196,' + (.06 + S.flash * .45) + ')';
    ctx.beginPath(); ctx.arc(CX, CY, R * 1.08, 0, TAU); ctx.stroke();
    ctx.setLineDash([2, 8]); ctx.strokeStyle = 'rgba(46,230,196,.12)';
    ctx.beginPath(); ctx.arc(CX, CY, R * 1.35, S.scan * .3, S.scan * .3 + TAU); ctx.stroke(); ctx.setLineDash([]);

    const gx = .35 + S.tiltX, gy = S.rotY + S.tiltY;
    const cgx = Math.cos(gx), sgx = Math.sin(gx), cgy = Math.cos(gy), sgy = Math.sin(gy);
    const n = Math.floor(PTS * S.reveal), m = S.morph;
    let idx = 0;
    for (let si = 0; si < STRANDS; si++) {
      const s = strands[si];
      const inc = s.inc0 + (s.inc1 - s.inc0) * m, node = s.node0 + (s.node1 - s.node0) * m;
      const ci = Math.cos(inc), sn = Math.sin(inc), cn = Math.cos(node), snn = Math.sin(node);
      for (let j = 0; j < n; j++) {
        const t = j / PTS * TAU;
        const r = 1.08 + s.a * Math.sin(4 * t + s.ph + S.phase);
        let x = r * Math.cos(t), y = s.a * .6 * Math.sin(3 * t + s.ph), z = r * Math.sin(t);
        x += S.spread * s.a * 7 * Math.sin(2 * t + s.ph); y += S.spread * s.a * 7 * Math.cos(3 * t + s.ph);
        let y1 = y * ci - z * sn, z1 = y * sn + z * ci;
        let x2 = x * cn + z1 * snn, z2 = -x * snn + z1 * cn;
        let x3 = x2 * cgy + z2 * sgy, z3 = -x2 * sgy + z2 * cgy;
        let y4 = y1 * cgx - z3 * sgx, z4 = y1 * sgx + z3 * cgx;
        const f = 3 / (3 + z4);
        const px = CX + x3 * f * R, py = CY + y4 * f * R;
        let d = (S.scan - Math.atan2(py - CY, px - CX)) % TAU; if (d < 0) d += TAU;
        const h = d < .8 ? 1 - d / .8 : 0;
        const teal = (s.teal || s.k < m * .9 || h > .25) ? 1 : 0;
        proj[idx++] = px; proj[idx++] = py; proj[idx++] = z4;
        proj[idx++] = (teal ? 1 : -1) * Math.min(1, Math.max(.05, .55 * (f - .55)) * (teal ? 1.1 : .8) + h * .25 + S.flash * .08) * s.w;
      }
    }
    const drawLayer = back => {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < idx; i += 4) {
        const z = proj[i + 2];
        if ((z > 0) !== back) continue;
        const v = proj[i + 3], a = Math.abs(v);
        ctx.globalAlpha = Math.min(.6, a * SOFT.alpha) * (1 - Math.max(0, z) * .45);
        const sz = SOFT.size + a * SOFT.grow;
        ctx.drawImage(v > 0 ? SPR.teal : SPR.white, proj[i] - sz / 2, proj[i + 1] - sz / 2, sz, sz);
      }
      ctx.globalAlpha = 1;
    };
    drawLayer(true);
    drawServer(time);
    drawLayer(false);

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
    for (const sp of sparks) { ctx.globalAlpha = sp.a; ctx.drawImage(SPR.teal, sp.x - 3, sp.y - 3, 6, 6); }
    ctx.globalAlpha = 1;
  }

  if (reduce) {
    S.build = 1; S.reveal = 1; S.spread = 0;
    resize(); render(3240);
    return;
  }

  gsap.timeline()
    .to(S, { build: 1, duration: 1.4, ease: 'power3.out' })
    .to(S, { reveal: 1, duration: 2.2, ease: 'power2.inOut' }, .4)
    .to(S, { spread: 0, duration: 2.6, ease: 'expo.out' }, .5)
    .add(() => { spawnThreat(); }, 2.4);

  gsap.to(S, { rotY: TAU, duration: 40, repeat: -1, ease: 'none' });
  gsap.to(S, { phase: TAU, duration: 14, repeat: -1, ease: 'none' });
  gsap.to(S, { scan: TAU, duration: 6, repeat: -1, ease: 'none' });
  gsap.to(S, { bob: -8, duration: 3, repeat: -1, yoyo: true, ease: 'sine.inOut' });
  const qx = gsap.quickTo(S, 'tiltX', { duration: 1.2, ease: 'power3' });
  const qy = gsap.quickTo(S, 'tiltY', { duration: 1.2, ease: 'power3' });
  window.addEventListener('pointermove', e => {
    qy((e.clientX / window.innerWidth - .5) * .6);
    qx((e.clientY / window.innerHeight - .5) * .4);
  });
  gsap.ticker.add(render);
})();
