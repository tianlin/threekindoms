// Weather over the 战略地图, set by the month (seasons.js): slanting world-space rain streaks with lightning in the
// storm months, layered snowflakes drifting down in winter, peach and plum petals in spring, falling leaves in
// autumn. Particles live in a box that follows the view target and scales with the camera distance, so
// the weather reads the same at every zoom; each kind's intensity (0…1) sets how many are drawn.
import * as THREE from 'three';
import { canvasTex, rng } from './pixel.js';

const flakeTex = canvasTex(8, 8, (g) => {
  const gr = g.createRadialGradient(4, 4, 0.5, 4, 4, 4);
  gr.addColorStop(0, 'rgba(255,255,255,0.95)');
  gr.addColorStop(0.45, 'rgba(235,244,255,0.65)');
  gr.addColorStop(1, 'rgba(220,235,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 8, 8);
});
flakeTex.magFilter = flakeTex.minFilter = THREE.LinearFilter;
const petalTex = canvasTex(8, 8, (g) => {
  const gr = g.createRadialGradient(4, 4, 0.4, 4, 4, 3.8);
  gr.addColorStop(0, 'rgba(255,255,255,0.95)');
  gr.addColorStop(0.55, 'rgba(255,244,248,0.62)');
  gr.addColorStop(1, 'rgba(255,244,248,0)');
  g.fillStyle = gr; g.beginPath(); g.ellipse(4, 4, 3.6, 2.3, 0.35, 0, Math.PI * 2); g.fill();
});
petalTex.magFilter = petalTex.minFilter = THREE.LinearFilter;
const leafTex = canvasTex(5, 5, (g) => { g.fillStyle = '#fff'; g.fillRect(1, 1, 3, 3); g.fillRect(2, 0, 1, 1); g.fillRect(0, 2, 1, 1); g.fillRect(4, 3, 1, 1); g.fillStyle = '#c8c8c8'; g.fillRect(1, 3, 2, 1); });

// count particles in a unit box [-0.5, 0.5]³; the caller maps the box onto the world each frame.
function cloud(count, seed, tex, colors, size, opacity = 0.9, alphaTest = 0.08) {
  const r = rng(seed), pos = new Float32Array(count * 3), col = new Float32Array(count * 3), ph = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos.set([r() - 0.5, r() - 0.5, r() - 0.5], i * 3); ph[i] = r() * 100;
    const c = new THREE.Color(colors[(r() * colors.length) | 0]); col.set([c.r, c.g, c.b], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({ map: tex, size, vertexColors: true, transparent: true, opacity, alphaTest, depthWrite: false, fog: true });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.visible = false;
  return { pts, pos, ph, count, r };
}

// rain: { n, alpha, len } scale a scene's rain (how many streaks, how bright, how long) and flashK its lightning, all 1 by default.
// The war map passes less of each (src/war/board.js): the month's rain level, which the rules' views also read, is left alone.
export function createWeather(scene, { rain: { n: rainN = 1, alpha: rainA = 1, len: rainL = 1 } = {}, flashK = 1 } = {}) {
  // Rain: world-space line segments with soft vertex-color head-to-tail taper under additive blending.
  const RAIN = 2600, rr = rng(17), rainPos = new Float32Array(RAIN * 6), rainCol = new Float32Array(RAIN * 6), drops = new Float32Array(RAIN * 3);
  for (let i = 0; i < RAIN; i++) {
    drops.set([rr() - 0.5, rr() - 0.5, rr() - 0.5], i * 3);
    const o = i * 6;
    rainCol[o] = 0.62; rainCol[o + 1] = 0.72; rainCol[o + 2] = 0.82;
    rainCol[o + 3] = 0.04; rainCol[o + 4] = 0.06; rainCol[o + 5] = 0.10;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  rainGeo.setAttribute('color', new THREE.BufferAttribute(rainCol, 3));
  const rainMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.22, depthWrite: false, fog: true, blending: THREE.AdditiveBlending });
  const rain = new THREE.LineSegments(rainGeo, rainMat); rain.frustumCulled = false; rain.visible = false;
  // Two-layer snow: far fine mist + near soft flakes for miniature depth.
  const snowFar = cloud(1800, 23, flakeTex, ['#eef4ff', '#dce6f6', '#cfdcef'], 0.048, 0.58, 0.03);
  const snowNear = cloud(600, 41, flakeTex, ['#ffffff', '#f2f6ff'], 0.095, 0.78, 0.03);
  const petals = cloud(1400, 29, petalTex, ['#ffd6e0', '#ffc2d2', '#ffe8ef', '#f8a8be'], 0.09, 0.88, 0.22);
  const leaves = cloud(850, 31, leafTex, ['#e0782a', '#c8401e', '#f0b23c', '#b05a1e', '#d89a30'], 0.095, 0.9, 0.25);
  scene.add(rain, snowFar.pts, snowNear.pts, petals.pts, leaves.pts);
  const level = { rain: 0, snowfall: 0, petals: 0, fall: 0, thunder: 0 };
  let nextBolt = 6, secondBolt = -1, flash = 0;
  const wrap = (v) => v - Math.floor(v + 0.5); // keep a unit-box coordinate in [-0.5, 0.5)
  // Move a drifting cloud in box units: fall speed vy, wind, and a per-particle sway.
  const drift = (c, dt, t, vy, wind, sway, n) => {
    const { pos, ph } = c;
    for (let i = 0; i < n; i++) {
      const k = i * 3, p = ph[i];
      pos[k] = wrap(pos[k] + (wind + Math.sin(t * 1.3 + p) * sway) * dt);
      pos[k + 1] = wrap(pos[k + 1] - vy * (0.75 + (p % 1) * 0.5) * dt);
      pos[k + 2] = wrap(pos[k + 2] + Math.cos(t * 1.1 + p) * sway * 0.6 * dt);
    }
    c.pts.geometry.attributes.position.needsUpdate = true; c.pts.geometry.setDrawRange(0, n);
  };
  const place = (o, center, half, height) => { o.position.set(center.x, center.y + height / 2 - 0.2, center.z); o.scale.set(half * 2, height, half * 2); };
  return {
    set(l) { Object.assign(level, l); },
    // Lightning: 0…1 this frame (the scene brightens its sky light with it).
    get flash() { return flash * flashK; },
    dispose() { secondBolt = -1; },
    update(dt, t, center, dist) {
      const half = Math.max(6, dist * 0.55), height = Math.max(4, dist * 0.32);
      const sx = half * 2, sy = height;
      // Rain: computed directly in world space so streak angle matches exact velocity vector despite box aspect ratio.
      const nr = Math.round(RAIN * rainN * Math.min(1, level.rain));
      rain.visible = nr > 0;
      if (rain.visible) {
        const wLen = (0.34 + 0.14 * level.rain) * rainL * Math.max(0.65, Math.min(1.6, dist / 22));
        const windX = 0.28, fallY = -1.95; // unit-box speeds per sec
        const wvx = windX * sx, wvy = fallY * sy;
        const mag = Math.hypot(wvx, wvy) || 1;
        const tx = (-wvx / mag) * wLen, ty = (-wvy / mag) * wLen; // tail offset in world units
        const cy = center.y + height / 2 - 0.2;
        for (let i = 0; i < nr; i++) {
          const k = i * 3, speed = 0.85 + (i % 7) * 0.06;
          drops[k + 1] = wrap(drops[k + 1] + fallY * speed * dt);
          drops[k] = wrap(drops[k] + windX * speed * dt);
          const wx = center.x + drops[k] * sx, wy = cy + drops[k + 1] * sy, wz = center.z + drops[k + 2] * sx;
          const o = i * 6;
          rainPos[o] = wx; rainPos[o + 1] = wy; rainPos[o + 2] = wz;
          rainPos[o + 3] = wx + tx * speed; rainPos[o + 4] = wy + ty * speed; rainPos[o + 5] = wz;
        }
        rainGeo.attributes.position.needsUpdate = true; rainGeo.setDrawRange(0, nr * 2);
        rainMat.opacity = (0.14 + 0.14 * level.rain) * rainA;
        rain.position.set(0, 0, 0); rain.scale.set(1, 1, 1);
      }
      for (const [c, lv, vy, wind, sway, sizeK, sizeB] of [
        [snowFar, level.snowfall, 0.085, 0.015, 0.02, 0.036, 0.0012],
        [snowNear, level.snowfall, 0.125, 0.026, 0.032, 0.072, 0.0024],
        [petals, level.petals, 0.08, 0.06, 0.05, 0.078, 0.0024],
        [leaves, level.fall, 0.1, 0.05, 0.06, 0.068, 0.002],
      ]) {
        const n = Math.round(c.count * Math.min(1, lv));
        c.pts.visible = n > 0;
        if (n) { drift(c, dt, t, vy, wind, sway, n); place(c.pts, center, half, height); c.pts.material.size = sizeK + dist * sizeB; }
      }
      // Lightning in storms: a dt-driven double flicker (no unmanaged setTimeout).
      flash = Math.max(0, flash - dt * 5);
      if (secondBolt > 0) {
        secondBolt -= dt;
        if (secondBolt <= 0) { flash = 0.8; secondBolt = -1; }
      }
      if (level.thunder > 0.05) {
        nextBolt -= dt * level.thunder;
        if (nextBolt <= 0) { flash = 1; secondBolt = 0.14; nextBolt = 5 + Math.random() * 9; }
      }
    },
  };
}
