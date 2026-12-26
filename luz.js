// Luz indirecta calculada en el dispositivo. Sirve igual en la página, en un worker y en Node.
// Vóxeles de 6,25 cm para trazar rayos; sondas cada 12,5 cm que guardan la luz media y su dirección.
export const HV = .0625, ORI = [-.5, -2.25, -.125], NV = [232, 208, 46], HP = .125, NP = [116, 104, 23];
const [NX, NY, NZ] = NV, NXY = NX * NY, N3 = NXY * NZ, [PX, PY, PZ] = NP, PXY = PX * PY, P3 = PXY * PZ;
const medio = new Uint16Array(65536); { const f = new Float32Array(1), u = new Uint32Array(f.buffer); for (let i = 0; i < 65536; i++) { f[0] = i / 1024; const e = (u[0] >> 23 & 255) - 112; medio[i] = e <= 0 ? 0 : Math.min(31743, e << 10 | u[0] >> 13 & 1023); } } // tabla 0..64 a coma flotante de 16 bits
export class Luz {
  constructor() { this.alb = new Uint8Array(N3 * 3); this.nor = new Int8Array(N3 * 3); this.sol = new Uint8Array(N3); this.d = new Float32Array(N3); this.sv = null; }
  geometria(pos, col) { // pos: 9 números por triángulo en metros (este, norte, alto); col: 3 bytes por triángulo (lineal, 0-255)
    const { alb, nor, sol } = this; alb.fill(0); nor.fill(0); sol.fill(0); const k = 1 / HV;
    for (let t = 0, c = 0; t < pos.length; t += 9, c += 3) {
      const ax = (pos[t] - ORI[0]) * k, ay = (pos[t + 1] - ORI[1]) * k, az = (pos[t + 2] - ORI[2]) * k, ux = pos[t + 3] - pos[t], uy = pos[t + 4] - pos[t + 1], uz = pos[t + 5] - pos[t + 2], vx = pos[t + 6] - pos[t], vy = pos[t + 7] - pos[t + 1], vz = pos[t + 8] - pos[t + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz); if (l < 1e-7) continue; nx *= 127 / l; ny *= 127 / l; nz *= 127 / l;
      const lu = Math.hypot(ux, uy, uz) * k, lv = Math.hypot(vx, vy, vz) * k, nu = Math.min(400, Math.ceil(lu / .7)), nv = Math.min(400, Math.ceil(lv / .7));
      for (let i = 0; i <= nu; i++) for (let j = 0, m = Math.ceil(nv * (1 - i / nu)); j <= m; j++) { const u = nu ? i / nu : 0, v = m ? j / m * (1 - u) : 0;
        const X = Math.floor(ax + (ux * u + vx * v) * k - nx * .002), Y = Math.floor(ay + (uy * u + vy * v) * k - ny * .002), Z = Math.floor(az + (uz * u + vz * v) * k - nz * .002); if (X < 0 || Y < 0 || Z < 0 || X >= NX || Y >= NY || Z >= NZ) continue;
        const q = Z * NXY + Y * NX + X, q3 = q * 3; if (sol[q]) { alb[q3] = (alb[q3] + col[c]) >> 1; alb[q3 + 1] = (alb[q3 + 1] + col[c + 1]) >> 1; alb[q3 + 2] = (alb[q3 + 2] + col[c + 2]) >> 1; } else { sol[q] = 1; alb[q3] = col[c]; alb[q3 + 1] = col[c + 1]; alb[q3 + 2] = col[c + 2]; } nor[q3] = nx; nor[q3 + 1] = ny; nor[q3 + 2] = nz; }
    }
    this.distancias(); this.sv = null;
  }
  distancias() { // distancia aproximada al sólido más cercano, en vóxeles
    const { d, sol } = this, a = 1, b = Math.SQRT2, c = Math.sqrt(3), V = [[-1, 0, 0, a], [0, -1, 0, a], [0, 0, -1, a], [-1, -1, 0, b], [1, -1, 0, b], [-1, 0, -1, b], [1, 0, -1, b], [0, -1, -1, b], [0, 1, -1, b], [-1, -1, -1, c], [1, -1, -1, c], [-1, 1, -1, c], [1, 1, -1, c]].map(([x, y, z, w]) => [x + y * NX + z * NXY, w]);
    for (let i = 0; i < N3; i++) d[i] = sol[i] ? 0 : 40; const nv = V.length, O = V.map(v => v[0]), W = V.map(v => v[1]);
    for (let z = 1; z < NZ; z++) for (let y = 1; y < NY - 1; y++) for (let x = 1, i = z * NXY + y * NX + 1; x < NX - 1; x++, i++) { let m = d[i]; if (m) { for (let k = 0; k < nv; k++) { const q = d[i + O[k]] + W[k]; if (q < m) m = q; } d[i] = m; } }
    for (let z = NZ - 2; z >= 0; z--) for (let y = NY - 2; y > 0; y--) for (let x = NX - 2, i = z * NXY + y * NX + x; x > 0; x--, i--) { let m = d[i]; if (m) { for (let k = 0; k < nv; k++) { const q = d[i - O[k]] + W[k]; if (q < m) m = q; } d[i] = m; } }
  }
  // avanza desde (x,y,z) en vóxeles; devuelve el vóxel tocado o -1 si sale
  rayo(x, y, z, dx, dy, dz, max) { const d = this.d; let t = 0; for (let n = 0; n < 160 && t < max; n++) { const X = x | 0, Y = y | 0, Z = z | 0; if (x < 0 || y < 0 || z < 0 || X >= NX || Y >= NY || Z >= NZ) return -1; const i = Z * NXY + Y * NX + X, q = d[i]; if (q === 0) { this.t = t; this.hx = x; this.hy = y; this.hz = z; return i; } const s = q > 2.2 ? q * .88 - 1 : .8; x += dx * s; y += dy * s; z += dz * s; t += s; } return -2; }
  soleado(i) { // 1 si el sol llega a ese vóxel
    let v = this.sv[i]; if (v) return v - 1; const s = this.S, x = i % NX, y = ((i / NX) | 0) % NY, z = (i / NXY) | 0, i3 = i * 3, n = this.nor, g = n[i3] * s[0] + n[i3 + 1] * s[1] + n[i3 + 2] * s[2] > 0 ? .014 : -.014;
    v = this.rayo(x + .5 + n[i3] * g + s[0], y + .5 + n[i3 + 1] * g + s[1], z + .5 + n[i3 + 2] * g + s[2], s[0], s[1], s[2], 400) < 0 ? 1 : 0; this.sv[i] = v + 1; return v;
  }
  // o: {cielo:[rgb], sol:{dir,rgb}|null, lamparas:[{p,i:[rgb],cono,dir}], rayos, rebotes}
  prepara(o) {
    this.o = o; const A = this.A = new Float32Array(P3 * 3), D = this.D = new Float32Array(P3 * 3), val = this.val = new Uint8Array(P3); this.LA = new Float32Array(P3 * 3); this.LD = new Float32Array(P3 * 3); this.S = o.sol ? o.sol.dir : null; this.sv = new Uint8Array(N3);
    this.L = []; const r = HP / HV; for (let k = 0; k < PZ; k++) for (let j = 0; j < PY; j++) for (let i = 0; i < PX; i++) { const q = k * PXY + j * PX + i, v = ((k + .5) * r | 0) * NXY + ((j + .5) * r | 0) * NX + ((i + .5) * r | 0); if (this.d[v] >= 1 && !(this.mac && this.mac[q]) && this.util(i, j, k)) { val[q] = 1; this.L.push(q); } }
    this.lamparas(o.lamparas || []);
    const n = o.rayos || 48, R = this.R = [], G = Math.PI * (3 - Math.sqrt(5)); let s = 7; const az = () => (s = s * 16807 % 2147483647) / 2147483647;
    for (let g = 0; g < 64; g++) { const f = new Float32Array(n * 3), a = az() * 6.283, b = Math.acos(2 * az() - 1), c = az() * 6.283, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c); for (let i = 0; i < n; i++) { const z = 1 - (2 * i + 1) / n, r = Math.sqrt(1 - z * z), x = r * Math.cos(G * i), y = r * Math.sin(G * i), x1 = x * ca - y * sa, y1 = x * sa + y * ca, x2 = x1 * cb + z * sb, z2 = -x1 * sb + z * cb; f[i * 3] = x2 * cc - y1 * sc; f[i * 3 + 1] = x2 * sc + y1 * cc; f[i * 3 + 2] = z2; } R.push(f); }
    A.set(this.LA); D.set(this.LD); this.rellena(A, D); this.pos = 0; this.A2 = new Float32Array(P3 * 3); this.D2 = new Float32Array(P3 * 3); this.vuelta = 0; return this.L.length;
  }
  util(i, j, k) { const x = ORI[0] + (i + .5) * HP, y = ORI[1] + (j + .5) * HP; return !((x > 10.2 && y < 1.3) || (x > 12.6 && y < 3) || (y < -.35 && (x < 5.4 || x > 8.2)) || (x > 13.7 && y < 7.9)); }
  lamparas(L) { const { LA, LD } = this, k = 1 / HV; for (const l of L) { const px = (l.p[0] - ORI[0]) * k, py = (l.p[1] - ORI[1]) * k, pz = (l.p[2] - ORI[2]) * k, m = Math.max(...l.i), al = Math.min(7, Math.sqrt(m / .012)); if (m <= 0) continue;
    for (const q of this.L) { const i = q % PX, j = ((q / PX) | 0) % PY, z = (q / PXY) | 0, x = ORI[0] + (i + .5) * HP, y = ORI[1] + (j + .5) * HP, zz = ORI[2] + (z + .5) * HP; let dx = l.p[0] - x, dy = l.p[1] - y, dz = l.p[2] - zz; const r = Math.hypot(dx, dy, dz); if (r > al) continue; dx /= r; dy /= r; dz /= r; let f = 1 / Math.max(r * r, l.m || .06);
      if (l.dir) { const c = -(dx * l.dir[0] + dy * l.dir[1] + dz * l.dir[2]); f *= Math.min(1, Math.max(0, (c - l.cono) / (1 - l.cono) * 1.6)); if (f <= 0) continue; }
      const T = Math.max(0, r * k - (l.r || .16) * k), h = T > 1 ? this.rayo((x - ORI[0]) * k, (y - ORI[1]) * k, (zz - ORI[2]) * k, dx, dy, dz, T) : -2; if (h >= 0) continue; const q3 = q * 3; f /= 12.566; for (let c = 0; c < 3; c++) LA[q3 + c] += l.i[c] * f; const lum = (l.i[0] * .3 + l.i[1] * .59 + l.i[2] * .11) * f * 3; LD[q3] += dx * lum; LD[q3 + 1] += dy * lum; LD[q3 + 2] += dz * lum; } } }
  // calcula sondas durante «ms» milisegundos; devuelve true al acabar una vuelta
  paso(ms) {
    const fin = Date.now() + ms, { L, A, D, A2, D2, R, o, alb, nor, LA, LD } = this, r = HP / HV, C = o.cielo, S = o.sol, n = R[0].length / 3, K = 1 / 255, hor = o.horizonte || C.map(v => v * .55);
    while (this.pos < L.length) { const q = L[this.pos++], i = q % PX, j = ((q / PX) | 0) % PY, k = (q / PXY) | 0, x = (i + .5) * r, y = (j + .5) * r, z = (k + .5) * r, f = R[(q * 31 + this.vuelta * 17) % 64]; let a = 0, b = 0, c = 0, dx = 0, dy = 0, dz = 0;
      for (let m = 0; m < n; m++) { const X = f[m * 3], Y = f[m * 3 + 1], Z = f[m * 3 + 2], h = this.rayo(x, y, z, X, Y, Z, 330); let u, v, w;
        if (h < 0) { if (h === -2) continue; if (Z > 0) { const t = Math.min(1, Z * 2.2); u = hor[0] + (C[0] - hor[0]) * t; v = hor[1] + (C[1] - hor[1]) * t; w = hor[2] + (C[2] - hor[2]) * t; } else { u = hor[0] * .35; v = hor[1] * .33; w = hor[2] * .3; } }
        else { const h3 = h * 3, nn = nor[h3] * X + nor[h3 + 1] * Y + nor[h3 + 2] * Z, sg = nn > 0 ? -1 / 127 : 1 / 127, Nx = nor[h3] * sg, Ny = nor[h3 + 1] * sg, Nz = nor[h3 + 2] * sg;
          let pi = ((this.hx - X * 1.3 + Nx * .9) / r) | 0, pj = ((this.hy - Y * 1.3 + Ny * .9) / r) | 0, pk = ((this.hz - Z * 1.3 + Nz * .9) / r) | 0; if (pi >= PX) pi = PX - 1; if (pj >= PY) pj = PY - 1; if (pk >= PZ) pk = PZ - 1; const p = (pk * PXY + pj * PX + pi) * 3, l0 = A[p] * .3 + A[p + 1] * .59 + A[p + 2] * .11, g = l0 > 1e-6 ? Math.max(.1, 1 + .667 * (D[p] * Nx + D[p + 1] * Ny + D[p + 2] * Nz) / l0) : 1;
          u = A[p] * g; v = A[p + 1] * g; w = A[p + 2] * g; if (S) { const cs = Nx * S.dir[0] + Ny * S.dir[1] + Nz * S.dir[2]; if (cs > .02 && this.soleado(h)) { const e = cs / Math.PI; u += S.rgb[0] * e; v += S.rgb[1] * e; w += S.rgb[2] * e; } } u *= alb[h3] * K; v *= alb[h3 + 1] * K; w *= alb[h3 + 2] * K; }
        a += u; b += v; c += w; const l = u * .3 + v * .59 + w * .11; dx += l * X; dy += l * Y; dz += l * Z; }
      const q3 = q * 3, e = 1 / n; A2[q3] = a * e + LA[q3]; A2[q3 + 1] = b * e + LA[q3 + 1]; A2[q3 + 2] = c * e + LA[q3 + 2]; D2[q3] = dx * e * 3 + LD[q3]; D2[q3 + 1] = dy * e * 3 + LD[q3 + 1]; D2[q3 + 2] = dz * e * 3 + LD[q3 + 2];
      if (!(this.pos & 63) && Date.now() > fin) return false; }
    this.suaviza(A2, A); this.suaviza(D2, D); this.suaviza2(A, D); this.suaviza2(A, D);
    if (this.vuelta >= 2) { const n = this.vuelta - 1; if (n === 1) { this.mA = new Float32Array(A); this.mD = new Float32Array(D); } else { const k = 1 / n, { mA, mD } = this; for (let i = 0; i < A.length; i++) { mA[i] += (A[i] - mA[i]) * k; mD[i] += (D[i] - mD[i]) * k; } A.set(mA); D.set(mD); } } this.rellena(A, D); this.pos = 0; this.vuelta++; return true;
  }
  suaviza(a, b) { const { L, val } = this, O = [1, -1, PX, -PX, PXY, -PXY]; for (const q of L) { const q3 = q * 3; let x = a[q3] * 2, y = a[q3 + 1] * 2, z = a[q3 + 2] * 2, w = 2; for (let k = 0; k < 6; k++) { const p = q + O[k]; if (p >= 0 && p < P3 && val[p]) { x += a[p * 3]; y += a[p * 3 + 1]; z += a[p * 3 + 2]; w++; } } b[q3] = x / w; b[q3 + 1] = y / w; b[q3 + 2] = z / w; } }
  suaviza2(A, D) { const a = new Float32Array(A), d = new Float32Array(D); this.suaviza(a, A); this.suaviza(d, D); }
  rellena(A, D) { // las sondas dentro de un muro copian la luz del lado más oscuro
    const v = new Uint8Array(this.val), O = [1, -1, PX, -PX, PXY, -PXY, PX + 1, PX - 1, -PX + 1, -PX - 1]; for (let r = 0; r < 2; r++) { const L = []; for (let q = 0; q < P3; q++) { if (v[q]) continue; let m = 1e9, b = -1; for (const o of O) { const p = q + o; if (p < 0 || p >= P3 || !v[p]) continue; const l = A[p * 3] + A[p * 3 + 1] + A[p * 3 + 2]; if (l < m) { m = l; b = p; } } if (b >= 0) { L.push(q); for (let c = 0; c < 3; c++) { A[q * 3 + c] = A[b * 3 + c]; D[q * 3 + c] = D[b * 3 + c]; } } } for (const q of L) v[q] = 1; } }
  salida() { // texturas: a = luz media (RGBA de 16 bits), b = dirección dominante (RGBA de 8 bits)
    const a = new Uint16Array(P3 * 4), b = new Uint8Array(P3 * 4), { A, D } = this; for (let q = 0; q < P3; q++) { const i = q * 3, o = q * 4, l = Math.max(1e-6, A[i] * .3 + A[i + 1] * .59 + A[i + 2] * .11); for (let c = 0; c < 3; c++) { a[o + c] = medio[Math.min(65535, A[i + c] * 1024) | 0]; b[o + c] = Math.max(0, Math.min(255, 127.5 + D[i + c] / l * 42.5)); } a[o + 3] = 15360; b[o + 3] = 255; } return { a, b }; }
  ao() { const u = new Uint8Array(N3), d = this.d; for (let i = 0; i < N3; i++) u[i] = Math.min(255, Math.max(0, d[i] - .5) * 32); return u; } // 1 unidad = 1/32 de vóxel
}
if (typeof self !== 'undefined' && typeof window === 'undefined' && self.postMessage) {
  const l = new Luz(); let tarea = 0; self.onmessage = async e => { const m = e.data; ++tarea; if (m.pos) { l.mac = m.mac; l.geometria(m.pos, m.col); const u = l.ao(); self.postMessage({ ao: u, id: m.id }, [u.buffer]); }
    if (m.o) { const yo = ++tarea; l.prepara(m.o); for (let v = 0; v < m.o.rebotes; v++) { while (!l.paso(40)) { await new Promise(r => setTimeout(r)); if (yo !== tarea) return; } const s = l.salida(); self.postMessage({ ...s, id: m.id, vuelta: v + 1, de: m.o.rebotes }, [s.a.buffer, s.b.buffer]); } } };
}
