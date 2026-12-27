/**
 * Small DSP helpers for the modem (SOUND-DUEL.md "The modem"): an in-place
 * radix-4/radix-2 FFT with its tables built once, and Kaiser-windowed FIR design.
 * Pure arithmetic on typed arrays, so they run unchanged in the AudioWorklet:
 * everything is allocated in a constructor, never per call.
 */

function bitrevSwap(re: Float64Array, im: Float64Array, swaps: Uint32Array): void {
  for (let p = 0, m = swaps.length; p < m; p += 2) {
    const i = swaps[p]!;
    const j = swaps[p + 1]!;
    const tr = re[i]!;
    re[i] = re[j]!;
    re[j] = tr;
    const ti = im[i]!;
    im[i] = im[j]!;
    im[j] = ti;
  }
}

function stage1Only(re: Float64Array, im: Float64Array, n: number): void {
  for (let i = 0; i < n; i += 2) {
    const x0r = re[i]!;
    const x0i = im[i]!;
    const x1r = re[i + 1]!;
    const x1i = im[i + 1]!;
    re[i] = x0r + x1r;
    im[i] = x0i + x1i;
    re[i + 1] = x0r - x1r;
    im[i + 1] = x0i - x1i;
  }
}

function stage2OnlyFwd(re: Float64Array, im: Float64Array, n: number): void {
  for (let i = 0; i < n; i += 4) {
    const x0r = re[i]!;
    const x0i = im[i]!;
    const x2r = re[i + 2]!;
    const x2i = im[i + 2]!;
    re[i] = x0r + x2r;
    im[i] = x0i + x2i;
    re[i + 2] = x0r - x2r;
    im[i + 2] = x0i - x2i;
    const x1r = re[i + 1]!;
    const x1i = im[i + 1]!;
    const x3r = re[i + 3]!;
    const x3i = im[i + 3]!;
    re[i + 1] = x1r + x3i;
    im[i + 1] = x1i - x3r;
    re[i + 3] = x1r - x3i;
    im[i + 3] = x1i + x3r;
  }
}

function stage2OnlyInv(re: Float64Array, im: Float64Array, n: number): void {
  for (let i = 0; i < n; i += 4) {
    const x0r = re[i]!;
    const x0i = im[i]!;
    const x2r = re[i + 2]!;
    const x2i = im[i + 2]!;
    re[i] = x0r + x2r;
    im[i] = x0i + x2i;
    re[i + 2] = x0r - x2r;
    im[i + 2] = x0i - x2i;
    const x1r = re[i + 1]!;
    const x1i = im[i + 1]!;
    const x3r = re[i + 3]!;
    const x3i = im[i + 3]!;
    re[i + 1] = x1r - x3i;
    im[i + 1] = x1i + x3r;
    re[i + 3] = x1r + x3i;
    im[i + 3] = x1i - x3r;
  }
}

function stage12Fwd(re: Float64Array, im: Float64Array, n: number): void {
  for (let i = 0; i < n; i += 4) {
    const x0r = re[i]!;
    const x0i = im[i]!;
    const x1r = re[i + 1]!;
    const x1i = im[i + 1]!;
    const x2r = re[i + 2]!;
    const x2i = im[i + 2]!;
    const x3r = re[i + 3]!;
    const x3i = im[i + 3]!;
    const u0r = x0r + x1r;
    const u0i = x0i + x1i;
    const u1r = x0r - x1r;
    const u1i = x0i - x1i;
    const u2r = x2r + x3r;
    const u2i = x2i + x3i;
    const u3r = x2r - x3r;
    const u3i = x2i - x3i;
    re[i] = u0r + u2r;
    im[i] = u0i + u2i;
    re[i + 1] = u1r + u3i;
    im[i + 1] = u1i - u3r;
    re[i + 2] = u0r - u2r;
    im[i + 2] = u0i - u2i;
    re[i + 3] = u1r - u3i;
    im[i + 3] = u1i + u3r;
  }
}

function stage12Inv(re: Float64Array, im: Float64Array, n: number): void {
  for (let i = 0; i < n; i += 4) {
    const x0r = re[i]!;
    const x0i = im[i]!;
    const x1r = re[i + 1]!;
    const x1i = im[i + 1]!;
    const x2r = re[i + 2]!;
    const x2i = im[i + 2]!;
    const x3r = re[i + 3]!;
    const x3i = im[i + 3]!;
    const u0r = x0r + x1r;
    const u0i = x0i + x1i;
    const u1r = x0r - x1r;
    const u1i = x0i - x1i;
    const u2r = x2r + x3r;
    const u2i = x2i + x3i;
    const u3r = x2r - x3r;
    const u3i = x2i - x3i;
    re[i] = u0r + u2r;
    im[i] = u0i + u2i;
    re[i + 1] = u1r - u3i;
    im[i + 1] = u1i + u3r;
    re[i + 2] = u0r - u2r;
    im[i + 2] = u0i - u2i;
    re[i + 3] = u1r + u3i;
    im[i + 3] = u1i - u3r;
  }
}

function radix4StageFwd(re: Float64Array, im: Float64Array, ct: Float64Array, st: Float64Array, n: number, q: number, step4: number): void {
  const q2 = q << 1;
  const q3 = q2 + q;
  const len4 = q << 2;
  const step2 = step4 << 1;
  const step3 = step2 + step4;
  for (let i = 0; i < n; i += len4) {
    const i1 = i + q;
    const i2 = i + q2;
    const i3 = i + q3;
    const a0r = re[i]!;
    const a0i = im[i]!;
    const a1r = re[i1]!;
    const a1i = im[i1]!;
    const a2r = re[i2]!;
    const a2i = im[i2]!;
    const a3r = re[i3]!;
    const a3i = im[i3]!;
    const u0r = a0r + a1r;
    const u0i = a0i + a1i;
    const u1r = a0r - a1r;
    const u1i = a0i - a1i;
    const u2r = a2r + a3r;
    const u2i = a2i + a3i;
    const u3r = a2r - a3r;
    const u3i = a2i - a3i;
    re[i] = u0r + u2r;
    im[i] = u0i + u2i;
    re[i1] = u1r + u3i;
    im[i1] = u1i - u3r;
    re[i2] = u0r - u2r;
    im[i2] = u0i - u2i;
    re[i3] = u1r - u3i;
    im[i3] = u1i + u3r;

    for (let k = 1, t1 = step4, t2 = step2, t3 = step3; k < q; k++, t1 += step4, t2 += step2, t3 += step3) {
      const j0 = i + k;
      const j1 = j0 + q;
      const j2 = j0 + q2;
      const j3 = j0 + q3;
      const x0r = re[j0]!;
      const x0i = im[j0]!;
      const x1r = re[j1]!;
      const x1i = im[j1]!;
      const x2r = re[j2]!;
      const x2i = im[j2]!;
      const x3r = re[j3]!;
      const x3i = im[j3]!;
      const w1r = ct[t1]!;
      const w1i = st[t1]!;
      const w2r = ct[t2]!;
      const w2i = st[t2]!;
      const w3r = ct[t3]!;
      const w3i = st[t3]!;
      const t1r = x1r * w2r - x1i * w2i;
      const t1i = x1r * w2i + x1i * w2r;
      const t2r = x2r * w1r - x2i * w1i;
      const t2i = x2r * w1i + x2i * w1r;
      const t3r = x3r * w3r - x3i * w3i;
      const t3i = x3r * w3i + x3i * w3r;
      const v0r = x0r + t1r;
      const v0i = x0i + t1i;
      const v1r = x0r - t1r;
      const v1i = x0i - t1i;
      const v2r = t2r + t3r;
      const v2i = t2i + t3i;
      const v3r = t2r - t3r;
      const v3i = t2i - t3i;
      re[j0] = v0r + v2r;
      im[j0] = v0i + v2i;
      re[j1] = v1r + v3i;
      im[j1] = v1i - v3r;
      re[j2] = v0r - v2r;
      im[j2] = v0i - v2i;
      re[j3] = v1r - v3i;
      im[j3] = v1i + v3r;
    }
  }
}

function radix4StageInv(re: Float64Array, im: Float64Array, ct: Float64Array, st: Float64Array, n: number, q: number, step4: number): void {
  const q2 = q << 1;
  const q3 = q2 + q;
  const len4 = q << 2;
  const step2 = step4 << 1;
  const step3 = step2 + step4;
  for (let i = 0; i < n; i += len4) {
    const i1 = i + q;
    const i2 = i + q2;
    const i3 = i + q3;
    const a0r = re[i]!;
    const a0i = im[i]!;
    const a1r = re[i1]!;
    const a1i = im[i1]!;
    const a2r = re[i2]!;
    const a2i = im[i2]!;
    const a3r = re[i3]!;
    const a3i = im[i3]!;
    const u0r = a0r + a1r;
    const u0i = a0i + a1i;
    const u1r = a0r - a1r;
    const u1i = a0i - a1i;
    const u2r = a2r + a3r;
    const u2i = a2i + a3i;
    const u3r = a2r - a3r;
    const u3i = a2i - a3i;
    re[i] = u0r + u2r;
    im[i] = u0i + u2i;
    re[i1] = u1r - u3i;
    im[i1] = u1i + u3r;
    re[i2] = u0r - u2r;
    im[i2] = u0i - u2i;
    re[i3] = u1r + u3i;
    im[i3] = u1i - u3r;

    for (let k = 1, t1 = step4, t2 = step2, t3 = step3; k < q; k++, t1 += step4, t2 += step2, t3 += step3) {
      const j0 = i + k;
      const j1 = j0 + q;
      const j2 = j0 + q2;
      const j3 = j0 + q3;
      const x0r = re[j0]!;
      const x0i = im[j0]!;
      const x1r = re[j1]!;
      const x1i = im[j1]!;
      const x2r = re[j2]!;
      const x2i = im[j2]!;
      const x3r = re[j3]!;
      const x3i = im[j3]!;
      const w1r = ct[t1]!;
      const w1i = st[t1]!;
      const w2r = ct[t2]!;
      const w2i = st[t2]!;
      const w3r = ct[t3]!;
      const w3i = st[t3]!;
      const t1r = x1r * w2r - x1i * w2i;
      const t1i = x1r * w2i + x1i * w2r;
      const t2r = x2r * w1r - x2i * w1i;
      const t2i = x2r * w1i + x2i * w1r;
      const t3r = x3r * w3r - x3i * w3i;
      const t3i = x3r * w3i + x3i * w3r;
      const v0r = x0r + t1r;
      const v0i = x0i + t1i;
      const v1r = x0r - t1r;
      const v1i = x0i - t1i;
      const v2r = t2r + t3r;
      const v2i = t2i + t3i;
      const v3r = t2r - t3r;
      const v3i = t2i - t3i;
      re[j0] = v0r + v2r;
      im[j0] = v0i + v2i;
      re[j1] = v1r - v3i;
      im[j1] = v1i + v3r;
      re[j2] = v0r - v2r;
      im[j2] = v0i - v2i;
      re[j3] = v1r + v3i;
      im[j3] = v1i - v3r;
    }
  }
}

function radix2Stage(re: Float64Array, im: Float64Array, ct: Float64Array, st: Float64Array, n: number, half: number, step: number): void {
  const len = half << 1;
  for (let i = 0; i < n; i += len) {
    const b0 = i + half;
    const a0r = re[i]!;
    const a0i = im[i]!;
    const b0r = re[b0]!;
    const b0i = im[b0]!;
    re[i] = a0r + b0r;
    im[i] = a0i + b0i;
    re[b0] = a0r - b0r;
    im[b0] = a0i - b0i;
    for (let k = 1, t = step; k < half; k++, t += step) {
      const wr = ct[t]!;
      const wi = st[t]!;
      const a = i + k;
      const b = a + half;
      const br = re[b]!;
      const bi = im[b]!;
      const xr = br * wr - bi * wi;
      const xi = br * wi + bi * wr;
      const ar = re[a]!;
      const ai = im[a]!;
      re[a] = ar + xr;
      im[a] = ai + xi;
      re[b] = ar - xr;
      im[b] = ai - xi;
    }
  }
}

/** In-place complex FFT of a fixed power-of-two size. */
export class FFT {
  readonly size: number;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly negSin: Float64Array;
  /** Precomputed bit-reversal swap index pairs [i0, j0, i1, j1, ...] with j > i. */
  private readonly swapPairs: Uint32Array;

  constructor(size: number) {
    if (size < 2 || (size & (size - 1)) !== 0) throw new RangeError(`FFT size ${size} is not a power of two`);
    this.size = size;
    // Twiddle factors W_N^m = cos(2*pi*m/N) ± j*sin(2*pi*m/N) for 0 <= m < twLen.
    // Radix-4 stages index t1 < N/4, t2 < N/2, and t3 = 3*k*step4 < 3N/4;
    // storing both +sin and -sin avoids sign multiplication in inner loops.
    const twLen = size >= 4 ? (3 * size) >> 2 : size >> 1;
    this.cos = new Float64Array(twLen);
    this.sin = new Float64Array(twLen);
    this.negSin = new Float64Array(twLen);
    for (let i = 0; i < twLen; i++) {
      const ang = (2 * Math.PI * i) / size;
      this.cos[i] = Math.cos(ang);
      const s = Math.sin(ang);
      this.sin[i] = s;
      this.negSin[i] = -s;
    }
    const bits = Math.log2(size);
    let pairCount = 0;
    for (let i = 0; i < size; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      if (r > i) pairCount++;
    }
    const swapPairs = new Uint32Array(pairCount * 2);
    for (let i = 0, p = 0; i < size; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      if (r > i) {
        swapPairs[p++] = i;
        swapPairs[p++] = r;
      }
    }
    this.swapPairs = swapPairs;
  }

  /** The transform's passes: the bit-reversal, then one per butterfly stage. */
  get passes(): number {
    return Math.log2(this.size) + 1;
  }

  /** X[k] = Σ x[n]·e^{∓j2πkn/M}: forward (−) or inverse (+, unscaled). */
  run(re: Float64Array, im: Float64Array, inverse: boolean): void {
    this.runPasses(re, im, inverse, 0, this.passes);
  }

  /**
   * Passes [first, last) of run(), so a large transform can be spread over
   * several audio blocks (pass 0 is the bit-reversal, pass p ≥ 1 the
   * butterflies of length 2^p).
   */
  runPasses(re: Float64Array, im: Float64Array, inverse: boolean, first: number, last: number): void {
    if (first >= last) return;
    const n = this.size;
    const endPass = Math.min(this.passes, last) - 1;
    if (first === 0) bitrevSwap(re, im, this.swapPairs);
    let pass = first > 1 ? first : 1;
    if (pass > endPass) return;

    if (pass === 1) {
      if (endPass >= 2) {
        if (inverse) stage12Inv(re, im, n);
        else stage12Fwd(re, im, n);
        pass = 3;
      } else {
        stage1Only(re, im, n);
        return;
      }
    }

    const ct = this.cos;
    const st = inverse ? this.sin : this.negSin;

    if (inverse) {
      for (; pass + 1 <= endPass; pass += 2) {
        const q = 1 << (pass - 1);
        radix4StageInv(re, im, ct, st, n, q, n / (q << 2));
      }
    } else {
      for (; pass + 1 <= endPass; pass += 2) {
        const q = 1 << (pass - 1);
        radix4StageFwd(re, im, ct, st, n, q, n / (q << 2));
      }
    }

    if (pass <= endPass) {
      if (pass === 2) {
        if (inverse) stage2OnlyInv(re, im, n);
        else stage2OnlyFwd(re, im, n);
      } else {
        const half = 1 << (pass - 1);
        radix2Stage(re, im, ct, st, n, half, n / (half << 1));
      }
    }
  }
}

/** The zeroth-order modified Bessel function, for Kaiser windows. */
function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 60; k++) {
    term *= q / (k * k);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return sum;
}

/** Kaiser β for a stopband `atten` dB down (Kaiser's formula). */
export function kaiserBeta(atten: number): number {
  if (atten > 50) return 0.1102 * (atten - 8.7);
  if (atten >= 21) return 0.5842 * Math.pow(atten - 21, 0.4) + 0.07886 * (atten - 21);
  return 0;
}

/**
 * A linear-phase band-pass FIR (odd length), passing loHz…hiHz with its
 * −6 dB points there: a Kaiser-windowed difference of two sincs. Unit gain in
 * the passband.
 */
export function bandpassFir(sr: number, loHz: number, hiHz: number, length: number, atten = 60): Float64Array {
  if ((length & 1) === 0) throw new RangeError("the FIR length must be odd");
  const h = new Float64Array(length);
  const mid = (length - 1) / 2;
  const beta = kaiserBeta(atten);
  const i0b = besselI0(beta);
  const a = loHz / sr;
  const b = hiHz / sr;
  for (let i = 0; i < length; i++) {
    const n = i - mid;
    const ideal = n === 0 ? 2 * (b - a) : (Math.sin(2 * Math.PI * b * n) - Math.sin(2 * Math.PI * a * n)) / (Math.PI * n);
    const r = n / mid;
    h[i] = ideal * (besselI0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / i0b);
  }
  return h;
}

/**
 * The k-th smallest of a[0 … n − 1] (k from 0), found in place by Hoare's
 * selection: no allocation, no recursion. Reorders a.
 */
export function selectInPlace(a: Float64Array, n: number, k: number): number {
  let lo = 0;
  let hi = n - 1;
  while (hi > lo) {
    const pivot = a[(lo + hi) >> 1]!;
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (a[i]! < pivot) i++;
      while (a[j]! > pivot) j--;
      if (i <= j) {
        const t = a[i]!;
        a[i] = a[j]!;
        a[j] = t;
        i++;
        j--;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else break;
  }
  return a[k]!;
}
