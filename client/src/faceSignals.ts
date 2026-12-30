// 「本物の顔か」判定の信号計算（純関数。端末内処理のみ）。
// アニメ・イラスト・漫画の顔や画面・印刷物を撮った顔を弾くため、
// ランドマーク配置と顔まわりの質感から「2次元らしさ」を採点する。

export interface FaceBoxLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 2次元らしさスコアがこれを超えたら「本物の顔を撮ってね」で弾く */
export const FLAT_REJECT_SCORE = 0.62;

export interface FlatSignals {
  detScore: number;
  flatRatio: number;
  paletteRatio: number;
  topColorShare: number;
  edgeRatio: number;
  cheekTexture: number;
  centerTexture: number;
  eyeBandDarkRatio: number;
  midGradientRatio: number;
  meanSaturation: number;
  saturatedRatio: number;
  moireRatio: number;
  chromaMoireRatio: number;
  eyeWidthRatio: number | null;
  eyeAspect: number | null;
  mouthWidthRatio: number | null;
  landmarkSpread: number | null;
  flatScore: number;
}

/** 0〜1 のランプ（v が lo 以下で0、hi 以上で1） */
function ramp(v: number, lo: number, hi: number): number {
  if (hi === lo) return v >= hi ? 1 : 0;
  return Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
}

/** 1次元FFT（radix-2、長さは2の冪） */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i] ?? 0;
      re[i] = re[j] ?? 0;
      re[j] = tr;
      const ti = im[i] ?? 0;
      im[i] = im[j] ?? 0;
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k] ?? 0;
        const ui = im[i + k] ?? 0;
        const vr = (re[i + k + len / 2] ?? 0) * cwr - (im[i + k + len / 2] ?? 0) * cwi;
        const vi = (re[i + k + len / 2] ?? 0) * cwi + (im[i + k + len / 2] ?? 0) * cwr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
}

/**
 * 顔中央128×128パッチの周期成分の割合。画面撮影の画素グリッドや
 * 印刷の網点は周期2〜6pxに強いピークが出る。
 */
function patchMoireRatio(lum: Float32Array, size: number): number {
  const n = 128;
  const ox = Math.floor(size / 2 - n / 2);
  const oy = Math.floor(size * 0.55 - n / 2);
  const re = new Float64Array(n * n);
  const im = new Float64Array(n * n);
  let mean = 0;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) mean += lum[(oy + y) * size + (ox + x)] ?? 0;
  mean /= n * n;
  // Hann窓で境界の影響を抑える
  for (let y = 0; y < n; y++) {
    const wy = 0.5 - 0.5 * Math.cos((2 * Math.PI * y) / (n - 1));
    for (let x = 0; x < n; x++) {
      const wx = 0.5 - 0.5 * Math.cos((2 * Math.PI * x) / (n - 1));
      re[y * n + x] = ((lum[(oy + y) * size + (ox + x)] ?? 0) - mean) * wx * wy;
    }
  }
  const rowRe = new Float64Array(n);
  const rowIm = new Float64Array(n);
  for (let y = 0; y < n; y++) {
    rowRe.set(re.subarray(y * n, y * n + n));
    rowIm.set(im.subarray(y * n, y * n + n));
    fft(rowRe, rowIm);
    re.set(rowRe, y * n);
    im.set(rowIm, y * n);
  }
  const colRe = new Float64Array(n);
  const colIm = new Float64Array(n);
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      colRe[y] = re[y * n + x] ?? 0;
      colIm[y] = im[y * n + x] ?? 0;
    }
    fft(colRe, colIm);
    for (let y = 0; y < n; y++) {
      re[y * n + x] = colRe[y] ?? 0;
      im[y * n + x] = colIm[y] ?? 0;
    }
  }
  let total = 0;
  let band = 0;
  for (let fy = 0; fy < n; fy++) {
    const ky = fy <= n / 2 ? fy : fy - n;
    for (let fx = 0; fx < n; fx++) {
      const kx = fx <= n / 2 ? fx : fx - n;
      const freq = Math.hypot(kx, ky);
      if (freq < 3) continue; // 低周波（顔の陰影）は除く
      const e = (re[fy * n + fx] ?? 0) ** 2 + (im[fy * n + fx] ?? 0) ** 2;
      total += e;
      const period = n / freq;
      if (period >= 2 && period <= 6.5) band += e;
    }
  }
  return total > 0 ? band / total : 0;
}

/** 顔クロップ（size×size RGBA）から質感シグナルを計算する純関数 */
export function textureSignalsFromPixels(px: Uint8ClampedArray, size: number) {
  const lum = new Float32Array(size * size);
  const chroma = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    lum[i] =
      0.299 * (px[i * 4] ?? 0) + 0.587 * (px[i * 4 + 1] ?? 0) + 0.114 * (px[i * 4 + 2] ?? 0);
    // 画面のRGBサブピクセル縞は色差に周期模様として強く出る
    chroma[i] = (px[i * 4] ?? 0) - (px[i * 4 + 2] ?? 0);
  }
  // 顔の楕円内だけを見る（背景の平坦さに引っ張られないように）
  const inFace = (x: number, y: number) => {
    const dx = (x / size - 0.5) / 0.4;
    const dy = (y / size - 0.52) / 0.46;
    return dx * dx + dy * dy <= 1;
  };
  let faceCount = 0;
  let flatCount = 0;
  let edgeCount = 0;
  let midGradientCount = 0;
  let eyeBandCount = 0;
  let eyeBandDark = 0;
  let satSum = 0;
  let saturatedCount = 0;
  const palette = new Set<number>();
  const colorCounts = new Map<number, number>();
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      if (!inFace(x, y)) continue;
      faceCount++;
      const i = y * size + x;
      const c = lum[i] ?? 0;
      // 近傍のばらつき（平坦な塗りはほぼ0）
      let mean = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) mean += lum[i + dy * size + dx] ?? 0;
      mean /= 9;
      let varSum = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const d = (lum[i + dy * size + dx] ?? 0) - mean;
          varSum += d * d;
        }
      if (Math.sqrt(varSum / 9) < 2.2) flatCount++;
      // 強い輪郭（イラストの線画）
      const gx = (lum[i + 1] ?? 0) - (lum[i - 1] ?? 0);
      const gy = (lum[i + size] ?? 0) - (lum[i - size] ?? 0);
      const grad = Math.hypot(gx, gy);
      if (grad > 110) edgeCount++;
      // 中間の勾配（写真の連続的な陰影）。セル塗りは平坦＋急な段差で中間が少ない
      if (grad >= 14 && grad <= 80) midGradientCount++;
      // 目もとの帯の暗い部分の割合（アニメの大きな目はここが広い）
      const nx = x / size;
      const ny = y / size;
      if (ny >= 0.3 && ny <= 0.52 && nx >= 0.16 && nx <= 0.84) {
        eyeBandCount++;
        if ((lum[i] ?? 255) < 75) eyeBandDark++;
      }
      void c;
      const r = px[i * 4] ?? 0;
      const g = px[i * 4 + 1] ?? 0;
      const b = px[i * 4 + 2] ?? 0;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
      satSum += sat;
      if (sat > 0.55 && maxC > 90) saturatedCount++;
      palette.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      colorCounts.set(key, (colorCounts.get(key) ?? 0) + 1);
    }
  }
  if (faceCount === 0) return null;
  const topColor = Math.max(...colorCounts.values());

  // 頬の質感：本物の肌は毛穴・ノイズで微細な凹凸、平坦な塗りはほぼ無し、
  // 画面撮影は画素グリッドで周期的な凹凸が強く出る
  let cheekSum = 0;
  let cheekCount = 0;
  for (const [ccx, ccy] of [
    [0.3, 0.6],
    [0.7, 0.6],
  ] as const) {
    const r = size * 0.11;
    for (let y = Math.floor(ccy * size - r); y < ccy * size + r; y++) {
      for (let x = Math.floor(ccx * size - r); x < ccx * size + r; x++) {
        if (x < 1 || y < 1 || x >= size - 1 || y >= size - 1) continue;
        const i = y * size + x;
        const lap =
          4 * (lum[i] ?? 0) -
          (lum[i - 1] ?? 0) -
          (lum[i + 1] ?? 0) -
          (lum[i - size] ?? 0) -
          (lum[i + size] ?? 0);
        cheekSum += Math.abs(lap);
        cheekCount++;
      }
    }
  }
  const cheekTexture = cheekCount > 0 ? cheekSum / cheekCount : 0;

  // 顔中央（鼻・頬・口まわり）の質感。髪が入りにくい範囲で見る
  let centerSum = 0;
  let centerCount = 0;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const dx = (x / size - 0.5) / 0.24;
      const dy = (y / size - 0.63) / 0.17;
      if (dx * dx + dy * dy > 1) continue;
      const i = y * size + x;
      const lap =
        4 * (lum[i] ?? 0) -
        (lum[i - 1] ?? 0) -
        (lum[i + 1] ?? 0) -
        (lum[i - size] ?? 0) -
        (lum[i + size] ?? 0);
      centerSum += Math.abs(lap);
      centerCount++;
    }
  }
  const centerTexture = centerCount > 0 ? centerSum / centerCount : 0;

  // モアレ：顔中央パッチの2次元FFTで、画面画素グリッドや印刷網点の
  // 周期（2〜6px）エネルギーの割合を見る
  const moireRatio = patchMoireRatio(lum, size);
  const chromaMoireRatio = patchMoireRatio(chroma, size);
  return {
    flatRatio: flatCount / faceCount,
    paletteRatio: palette.size / faceCount,
    topColorShare: topColor / faceCount,
    edgeRatio: edgeCount / faceCount,
    cheekTexture,
    centerTexture,
    eyeBandDarkRatio: eyeBandCount > 0 ? eyeBandDark / eyeBandCount : 0,
    midGradientRatio: midGradientCount / faceCount,
    meanSaturation: satSum / faceCount,
    saturatedRatio: saturatedCount / faceCount,
    moireRatio,
    chromaMoireRatio,
  };
}

/** ランドマーク配置の自然さ（大きな目・小さい口などイラスト顔の特徴） */
export function landmarkSignalsFromPoints(
  pts: { x: number; y: number }[],
  box: FaceBoxLike,
) {
  if (pts.length < 68) return null;
  const at = (i: number) => pts[i] ?? { x: 0, y: 0 };
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);
  // 68点: 顎0-16 / 左目36-41 / 右目42-47 / 鼻27-35 / 口48-67
  const jawWidth = dist(at(0), at(16));
  if (jawWidth <= 0) return null;
  const leftEyeW = dist(at(36), at(39));
  const rightEyeW = dist(at(42), at(45));
  const leftEyeH = (dist(at(37), at(41)) + dist(at(38), at(40))) / 2;
  const rightEyeH = (dist(at(43), at(47)) + dist(at(44), at(46))) / 2;
  const eyeWidthRatio = (leftEyeW + rightEyeW) / 2 / jawWidth;
  const eyeAspect =
    (leftEyeH / Math.max(leftEyeW, 1e-6) + rightEyeH / Math.max(rightEyeW, 1e-6)) / 2;
  const mouthWidthRatio = dist(at(48), at(54)) / jawWidth;
  const xs = pts.map((pt) => pt.x);
  const ys = pts.map((pt) => pt.y);
  const spreadW = Math.max(...xs) - Math.min(...xs);
  const spreadH = Math.max(...ys) - Math.min(...ys);
  const landmarkSpread =
    (spreadW * spreadH) / Math.max(box.width * box.height, 1e-9);
  return { eyeWidthRatio, eyeAspect, mouthWidthRatio, landmarkSpread };
}

export function flatScoreFromSignals(
  detScore: number,
  tex: ReturnType<typeof textureSignalsFromPixels>,
  lm: ReturnType<typeof landmarkSignalsFromPoints>,
  boxWidth = 1,
): FlatSignals {
  const signals: FlatSignals = {
    detScore,
    flatRatio: tex?.flatRatio ?? 0,
    paletteRatio: tex?.paletteRatio ?? 1,
    topColorShare: tex?.topColorShare ?? 0,
    edgeRatio: tex?.edgeRatio ?? 0,
    cheekTexture: tex?.cheekTexture ?? 5,
    centerTexture: tex?.centerTexture ?? 5,
    eyeBandDarkRatio: tex?.eyeBandDarkRatio ?? 0,
    midGradientRatio: tex?.midGradientRatio ?? 0.2,
    meanSaturation: tex?.meanSaturation ?? 0,
    saturatedRatio: tex?.saturatedRatio ?? 0,
    moireRatio: tex?.moireRatio ?? 0,
    chromaMoireRatio: tex?.chromaMoireRatio ?? 0,
    eyeWidthRatio: lm?.eyeWidthRatio ?? null,
    eyeAspect: lm?.eyeAspect ?? null,
    mouthWidthRatio: lm?.mouthWidthRatio ?? null,
    landmarkSpread: lm?.landmarkSpread ?? null,
    flatScore: 0,
  };
  // 各シグナルを0〜1にし、重み付きで合算。単独の弱い証拠では弾かず、
  // 複数がそろったときだけ超えるよう保守的に配分する
  // （実顔・暗い顔・小さい顔・イラスト顔・画面/印刷風のテスト画像で調整）
  let score = 0;
  // 平坦な塗り＋単色の占有（イラスト・漫画のセル塗り）
  score += 0.32 * ramp(signals.flatRatio, 0.2, 0.48);
  score += 0.16 * ramp(signals.topColorShare, 0.1, 0.24);
  // 色数の少なさ（漫画・フラットイラスト）
  score += 0.08 * (1 - ramp(signals.paletteRatio, 0.006, 0.025));
  // 中間の勾配の少なさ（写真の連続的な陰影が無い）
  score += 0.08 * (1 - ramp(signals.midGradientRatio, 0.1, 0.22));
  // 目もとの暗さが無さすぎる（明るい大きな目・平坦な肌）
  score += 0.1 * (1 - ramp(signals.eyeBandDarkRatio, 0.07, 0.16));
  // 頬・顔中央の質感が無さすぎる（平坦な塗り）
  score += 0.08 * (1 - ramp(Math.min(signals.cheekTexture, signals.centerTexture), 1.2, 3.5));
  // 画面・印刷の周期模様（モアレ・網点）。色差の周期（RGBサブピクセル縞）も見る
  score += 0.22 * ramp(signals.moireRatio, 0.3, 0.55);
  score += 0.14 * ramp(signals.chromaMoireRatio, 0.32, 0.58);
  // 彩度の高い部分の広さ（アニメの鮮やかな髪・目。実顔では小さい）
  score += 0.16 * ramp(signals.saturatedRatio, 0.05, 0.13);
  // 検出スコアの低さ（イラスト顔はモデルも確信が低いことが多い）
  score += 0.12 * (1 - ramp(signals.detScore, 0.42, 0.75));
  if (lm) {
    // 大きな目・縦長の目・小さい口（アニメ顔の配置）
    score += 0.14 * ramp(lm.eyeWidthRatio, 0.24, 0.34);
    score += 0.1 * ramp(lm.eyeAspect, 0.48, 0.75);
    score += 0.08 * (1 - ramp(lm.mouthWidthRatio, 0.22, 0.34));
    // ランドマークが顔枠に対して不自然に小さい／散らばる
    score += 0.08 * (1 - ramp(lm.landmarkSpread, 0.32, 0.55));
  }
  // 検出スコアが高い顔は本物の可能性が高いので、平坦さ系の証拠を割り引く
  // （暗い写真・白黒写真の平坦さを誤って弾かないため）
  score *= 1 - 0.38 * ramp(signals.detScore, 0.62, 0.9);
  // 小さい顔は拡大でぼやけて平坦に見えるため、証拠を割り引く
  if (boxWidth < 0.22) score *= 0.7;
  signals.flatScore = score;
  return signals;
}

/* ------------------------------------------------------------------ */
/* 画面・印刷物を撮った顔（リプレイ）の判定                            */
/*                                                                     */
/* 顔クロップを縮小するとモアレ・網点が消えてしまうため、できるだけ   */
/* 原寸に近いクロップで周期模様を見て、さらに写真全体で画面の縁・     */
/* ベゼル・印刷物の枠・反射（グレア）を見る。単独の弱い証拠では弾かず、*/
/* 複数がそろったときだけ超えるよう配分する。                          */
/* ------------------------------------------------------------------ */

/** リプレイらしさスコアがこれを超えたら「本物の顔を撮ってね」で弾く */
export const REPLAY_REJECT_SCORE = 0.6;

export interface ReplaySignals {
  /** 高周波成分の周期ピーク（自己相関、横方向 lag2〜10） */
  autocorrX: number;
  /** 同・縦方向 */
  autocorrY: number;
  /** 色差（R-B）の列方向の周期（画面のRGBサブピクセル縞） */
  chromaStripe: number;
  /** 原寸クロップ中央パッチのFFT周期成分割合 */
  moireRatio: number;
  /** 顔まわりの強い反射（明るく彩度の低い面）の広さ */
  glareRatio: number;
  /** 顔を囲む長方形の枠（画面の縁・ベゼル・紙の縁）の強さ 0〜1 */
  frameScore: number;
  /** 写真の外周が暗い帯（ベゼル）になっている辺の割合 */
  darkBorderRatio: number;
  replayScore: number;
}

/** 1次元信号の正規化自己相関ピーク（lag範囲内、周期模様があると高い） */
function autocorrPeak(values: Float32Array, minLag: number, maxLag: number): number {
  const n = values.length;
  if (n < maxLag * 3) return 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += values[i] ?? 0;
  mean /= n;
  let denom = 0;
  for (let i = 0; i < n; i++) denom += ((values[i] ?? 0) - mean) ** 2;
  if (denom <= 0) return 0;
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let num = 0;
    for (let i = 0; i + lag < n; i++) {
      num += ((values[i] ?? 0) - mean) * ((values[i + lag] ?? 0) - mean);
    }
    best = Math.max(best, num / denom);
  }
  return best;
}

/**
 * 原寸に近い顔クロップ（size×size RGBA）からリプレイ質感を見る。
 * 画面の画素グリッド・印刷の網点は、高周波成分に強い周期ピークを作る。
 * 本物の肌のノイズは周期を持たないのでピークは低い。
 */
export function replayTextureFromPixels(px: Uint8ClampedArray, size: number) {
  const lum = new Float32Array(size * size);
  const chroma = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    lum[i] =
      0.299 * (px[i * 4] ?? 0) + 0.587 * (px[i * 4 + 1] ?? 0) + 0.114 * (px[i * 4 + 2] ?? 0);
    chroma[i] = (px[i * 4] ?? 0) - (px[i * 4 + 2] ?? 0);
  }
  // 高周波成分（ラプラシアン）だけ残す。顔の陰影（低周波）は除く
  const hi = new Float32Array(size * size);
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const i = y * size + x;
      hi[i] =
        4 * (lum[i] ?? 0) -
        (lum[i - 1] ?? 0) -
        (lum[i + 1] ?? 0) -
        (lum[i - size] ?? 0) -
        (lum[i + size] ?? 0);
    }
  }
  // 顔中央の帯で、行ごと／列ごとの自己相関ピークを平均する
  // （髪や背景の強い輪郭に引っ張られないよう中央寄りの帯だけ見る）
  const bandLo = Math.floor(size * 0.3);
  const bandHi = Math.floor(size * 0.72);
  let sumX = 0;
  let sumY = 0;
  let rows = 0;
  for (let y = bandLo; y < bandHi; y += 4) {
    sumX += autocorrPeak(hi.subarray(y * size + bandLo, y * size + bandHi), 2, 10);
    rows++;
  }
  const col = new Float32Array(bandHi - bandLo);
  for (let x = bandLo; x < bandHi; x += 4) {
    for (let y = bandLo; y < bandHi; y++) col[y - bandLo] = hi[y * size + x] ?? 0;
    sumY += autocorrPeak(col, 2, 10);
  }
  const autocorrX = rows > 0 ? sumX / rows : 0;
  const autocorrY = rows > 0 ? sumY / rows : 0;

  // 色差の列平均の周期（画面のRGB縞は列方向に周期が出る）
  const colMean = new Float32Array(size);
  for (let x = 0; x < size; x++) {
    let s = 0;
    for (let y = bandLo; y < bandHi; y++) s += chroma[y * size + x] ?? 0;
    colMean[x] = s / Math.max(bandHi - bandLo, 1);
  }
  // 列平均の低周波（顔の色の偏り）を除いてから周期を見る。
  // そのままだと滑らかな色変化でも自己相関が高くなってしまう
  const colHi = new Float32Array(size);
  for (let x = 2; x < size - 2; x++) {
    colHi[x] =
      (colMean[x] ?? 0) - ((colMean[x - 2] ?? 0) + (colMean[x + 2] ?? 0)) / 2;
  }
  const chromaStripe = autocorrPeak(colHi.subarray(bandLo, bandHi), 2, 8);

  // 反射（グレア）：顔の楕円内で「明るく彩度が低い」画素の割合。
  // 画面・印刷物の反射は面で広がる。本物の顔のハイライトは小さい
  let faceCount = 0;
  let glareCount = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x / size - 0.5) / 0.42;
      const dy = (y / size - 0.52) / 0.48;
      if (dx * dx + dy * dy > 1) continue;
      faceCount++;
      const i = (y * size + x) * 4;
      const r = px[i] ?? 0;
      const g = px[i + 1] ?? 0;
      const b = px[i + 2] ?? 0;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      if (maxC > 236 && maxC - minC < 22) glareCount++;
    }
  }
  const glareRatio = faceCount > 0 ? glareCount / faceCount : 0;

  // FFTモアレ（中央128パッチ。クロップが大きいほど原寸に近い周期が見える）
  const moireRatio = size >= 160 ? patchMoireRatio(lum, size) : 0;
  // 高周波成分の強さ。ぼやけた写真・小さい顔の拡大では周期らしく見えても
  // 実体が無いので、周期証拠の重みをこれで割り引く
  let hiMean = 0;
  let hiCount = 0;
  for (let y = bandLo; y < bandHi; y++) {
    for (let x = bandLo; x < bandHi; x++) {
      hiMean += hi[y * size + x] ?? 0;
      hiCount++;
    }
  }
  hiMean /= Math.max(hiCount, 1);
  let hiVar = 0;
  for (let y = bandLo; y < bandHi; y++) {
    for (let x = bandLo; x < bandHi; x++) {
      hiVar += ((hi[y * size + x] ?? 0) - hiMean) ** 2;
    }
  }
  const hiStd = Math.sqrt(hiVar / Math.max(hiCount, 1));
  return { autocorrX, autocorrY, chromaStripe, glareRatio, moireRatio, hiStd };
}

/**
 * 写真全体（width×height RGBA、縮小済みでよい）から、顔を囲む
 * 長方形の枠（画面の縁・ベゼル・紙の縁）と外周の暗い帯を見る。
 * 窓枠など背景の直線だけでは超えず、顔を囲む複数辺がそろって初めて強い。
 */
export function frameSignalsFromPixels(
  px: Uint8ClampedArray,
  width: number,
  height: number,
  box: FaceBoxLike,
) {
  const lum = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    lum[i] =
      0.299 * (px[i * 4] ?? 0) + 0.587 * (px[i * 4 + 1] ?? 0) + 0.114 * (px[i * 4 + 2] ?? 0);
  }
  // 行ごとの「横に長い直線エッジ」の被覆率と、列ごとの縦エッジ被覆率
  const rowCover = new Float32Array(height);
  const colCover = new Float32Array(width);
  for (let y = 1; y < height - 1; y++) {
    let count = 0;
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (Math.abs((lum[i + width] ?? 0) - (lum[i - width] ?? 0)) > 48) count++;
    }
    rowCover[y] = count / width;
  }
  for (let x = 1; x < width - 1; x++) {
    let count = 0;
    for (let y = 1; y < height - 1; y++) {
      const i = y * width + x;
      if (Math.abs((lum[i + 1] ?? 0) - (lum[i - 1] ?? 0)) > 48) count++;
    }
    colCover[x] = count / height;
  }
  const faceTop = Math.floor(box.y * height);
  const faceBottom = Math.floor((box.y + box.height) * height);
  const faceLeft = Math.floor(box.x * width);
  const faceRight = Math.floor((box.x + box.width) * width);
  const maxIn = (arr: Float32Array, lo: number, hi: number) => {
    let best = 0;
    for (let i = Math.floor(Math.max(lo, 0)); i < Math.min(hi, arr.length); i++) {
      best = Math.max(best, arr[i] ?? 0);
    }
    return best;
  };
  // 顔の上下左右それぞれで、顔に近すぎない位置にある長い直線を探す
  const sides = [
    maxIn(rowCover, 0, Math.max(faceTop - height * 0.04, 0)),
    maxIn(rowCover, Math.min(faceBottom + height * 0.04, height), height),
    maxIn(colCover, 0, Math.max(faceLeft - width * 0.04, 0)),
    maxIn(colCover, Math.min(faceRight + width * 0.04, width), width),
  ];
  // ベゼル・紙の縁は「一様に暗い／明るい帯」としても現れる。
  // 暗い背景の写真と区別するため、行・列のばらつきが小さい
  // （ほぼ単色の）帯だけを数える
  const rowBand = new Float32Array(height);
  const colBand = new Float32Array(width);
  const colSum = new Float64Array(width);
  const colSq = new Float64Array(width);
  const colDarkCount = new Float64Array(width);
  const colLightCount = new Float64Array(width);
  for (let y = 0; y < height; y++) {
    let sum = 0;
    let sq = 0;
    let dark = 0;
    let light = 0;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const v = lum[i] ?? 0;
      sum += v;
      sq += v * v;
      const r = px[i * 4] ?? 0;
      const g = px[i * 4 + 1] ?? 0;
      const b = px[i * 4 + 2] ?? 0;
      const isLight =
        Math.min(r, g, b) > 225 && Math.max(r, g, b) - Math.min(r, g, b) < 24;
      if (v < 42) dark++;
      if (isLight) light++;
      colSum[x] = (colSum[x] ?? 0) + v;
      colSq[x] = (colSq[x] ?? 0) + v * v;
      if (v < 42) colDarkCount[x] = (colDarkCount[x] ?? 0) + 1;
      if (isLight) colLightCount[x] = (colLightCount[x] ?? 0) + 1;
    }
    const mean = sum / width;
    const std = Math.sqrt(Math.max(sq / width - mean * mean, 0));
    rowBand[y] =
      std < 8 ? Math.max(dark / width, light / width) : 0;
  }
  for (let x = 0; x < width; x++) {
    const mean = (colSum[x] ?? 0) / height;
    const std = Math.sqrt(Math.max((colSq[x] ?? 0) / height - mean * mean, 0));
    colBand[x] =
      std < 8
        ? Math.max((colDarkCount[x] ?? 0) / height, (colLightCount[x] ?? 0) / height)
        : 0;
  }
  const bandSides = [
    maxIn(rowBand, 0, Math.max(faceTop - height * 0.04, 0)),
    maxIn(rowBand, Math.min(faceBottom + height * 0.04, height), height),
    maxIn(colBand, 0, Math.max(faceLeft - width * 0.04, 0)),
    maxIn(colBand, Math.min(faceRight + width * 0.04, width), width),
  ];
  const strongSides = sides.filter(
    (s, i) => s > 0.5 || (bandSides[i] ?? 0) > 0.82,
  ).length;
  const frameScore =
    strongSides >= 3
      ? 1
      : strongSides === 2
        ? 0.55
        : strongSides === 1
          ? 0.2
          : 0;

  // 外周の暗い帯（ベゼル）。各辺の外側3%の平均輝度が暗ければ数える
  const bandMean = (x0: number, y0: number, x1: number, y1: number) => {
    let s = 0;
    let n = 0;
    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        s += lum[y * width + x] ?? 0;
        n++;
      }
    }
    return n > 0 ? s / n : 255;
  };
  const bx = Math.max(Math.floor(width * 0.03), 2);
  const by = Math.max(Math.floor(height * 0.03), 2);
  const darkSides = [
    bandMean(0, 0, width, by),
    bandMean(0, height - by, width, height),
    bandMean(0, 0, bx, height),
    bandMean(width - bx, 0, width, height),
  ].filter((m) => m < 42).length;
  const darkBorderRatio = darkSides / 4;
  return { frameScore, darkBorderRatio, strongSides };
}

export function replayScoreFromSignals(
  tex: ReturnType<typeof replayTextureFromPixels> | null,
  frame: ReturnType<typeof frameSignalsFromPixels> | null,
  faceWidthPx = 9999,
): ReplaySignals {
  const signals: ReplaySignals = {
    autocorrX: tex?.autocorrX ?? 0,
    autocorrY: tex?.autocorrY ?? 0,
    chromaStripe: tex?.chromaStripe ?? 0,
    moireRatio: tex?.moireRatio ?? 0,
    glareRatio: tex?.glareRatio ?? 0,
    frameScore: frame?.frameScore ?? 0,
    darkBorderRatio: frame?.darkBorderRatio ?? 0,
    replayScore: 0,
  };
  // 質感系の証拠。ぼやけ・小さい顔の拡大では周期らしく見えるだけなので、
  // 高周波の実体（hiStd）と顔のピクセル幅で割り引く
  const hiGate = tex ? ramp(tex.hiStd, 3, 9) : 0;
  const scaleGate = faceWidthPx < 170 ? 0.5 : faceWidthPx < 260 ? 0.8 : 1;
  let texScore = 0;
  // 周期模様：横・縦の両方に出るのが画面グリッド／網点の特徴。
  // 片方向だけ（髪の流れ・服の縞など）では弱く数える
  const bothPeriod = Math.min(signals.autocorrX, signals.autocorrY);
  const eitherPeriod = Math.max(signals.autocorrX, signals.autocorrY);
  texScore += 0.44 * ramp(bothPeriod, 0.22, 0.42);
  texScore += 0.14 * ramp(eitherPeriod, 0.38, 0.58);
  // RGBサブピクセル縞（色差の列周期）
  texScore += 0.2 * ramp(signals.chromaStripe, 0.25, 0.55);
  // FFTモアレ
  texScore += 0.26 * ramp(signals.moireRatio, 0.16, 0.42);
  // 反射は単独では弱い証拠（本物の写真でも光は入る）
  texScore += 0.14 * ramp(signals.glareRatio, 0.05, 0.16);
  texScore *= (0.35 + 0.65 * hiGate) * scaleGate;

  // 枠系の証拠。暗い背景の写真でも外周は暗くなるので、暗い帯は
  // 枠の直線とそろったときだけ強く数える
  let frameScore = 0;
  frameScore += 0.36 * signals.frameScore;
  frameScore +=
    0.16 *
    ramp(signals.darkBorderRatio, 0.75, 1) *
    (signals.frameScore > 0 ? 1 : 0.3);
  signals.replayScore = texScore + frameScore;
  return signals;
}

/* ------------------------------------------------------------------ */
/* ライブネス（カメラ撮影時の動き確認）                                */
/*                                                                     */
/* シャッター後の短い時間に複数フレームのランドマークを見て、          */
/* まばたき・顔の向きの変化・口の動きなど「平面のままでは起きない     */
/* 非剛体な変化」があるかを確認する。画面・印刷物を動かしても          */
/* ランドマーク全体が剛体として動くだけなので、平行移動だけでは        */
/* 通らない。判定はすべて端末内。                                      */
/* ------------------------------------------------------------------ */

export interface LiveFrame {
  /** 撮影開始からの経過ミリ秒 */
  t: number;
  box: FaceBoxLike;
  /** ランドマーク68点（相対座標） */
  landmarks: { x: number; y: number }[];
  score: number;
}

export interface LivenessResult {
  alive: boolean;
  frames: number;
  spanMs: number;
  blink: boolean;
  noseSwing: number;
  nonRigid: number;
  mouthSwing: number;
}

function eyeCenter(pts: { x: number; y: number }[], start: number) {
  let x = 0;
  let y = 0;
  for (let i = start; i < start + 6; i++) {
    x += pts[i]?.x ?? 0;
    y += pts[i]?.y ?? 0;
  }
  return { x: x / 6, y: y / 6 };
}

function eyeAspectOf(pts: { x: number; y: number }[], start: number): number {
  const at = (i: number) => pts[start + i] ?? { x: 0, y: 0 };
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);
  const w = dist(at(0), at(3));
  if (w <= 0) return 0;
  return (dist(at(1), at(5)) + dist(at(2), at(4))) / (2 * w);
}

/**
 * 複数フレームのランドマークから「生きている顔の動き」があるかを判定する
 * 純関数。両目の中心を基準に正規化し、剛体移動（平行移動・拡大・回転）を
 * 取り除いたうえで、鼻の振れ（顔の向き）・まばたき・口の開閉・
 * ランドマーク配置の非剛体な変化を見る。
 */
export function livenessFromFrames(frames: LiveFrame[]): LivenessResult {
  const valid = frames.filter((f) => f.landmarks.length >= 68);
  const spanMs =
    valid.length >= 2 ? (valid[valid.length - 1]?.t ?? 0) - (valid[0]?.t ?? 0) : 0;
  const empty: LivenessResult = {
    alive: false,
    frames: valid.length,
    spanMs,
    blink: false,
    noseSwing: 0,
    nonRigid: 0,
    mouthSwing: 0,
  };
  if (valid.length < 4 || spanMs < 700) return empty;

  interface Norm {
    noseX: number;
    eyeAspect: number;
    mouthOpen: number;
    /** 正規化済みランドマーク（目の中心原点・目間距離=1・目の傾き補正） */
    pts: { x: number; y: number }[];
  }
  const norms: Norm[] = [];
  for (const frame of valid) {
    const pts = frame.landmarks;
    const left = eyeCenter(pts, 36);
    const right = eyeCenter(pts, 42);
    const cx = (left.x + right.x) / 2;
    const cy = (left.y + right.y) / 2;
    const eyeDist = Math.hypot(right.x - left.x, right.y - left.y);
    if (eyeDist <= 0) continue;
    const angle = Math.atan2(right.y - left.y, right.x - left.x);
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    const normPts = pts.map((pt) => {
      const dx = (pt.x - cx) / eyeDist;
      const dy = (pt.y - cy) / eyeDist;
      return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
    });
    const nose = normPts[30] ?? { x: 0, y: 0 };
    const mouthTop = normPts[62] ?? { x: 0, y: 0 };
    const mouthBottom = normPts[66] ?? { x: 0, y: 0 };
    const mouthLeft = normPts[48] ?? { x: 0, y: 0 };
    const mouthRight = normPts[54] ?? { x: 0, y: 0 };
    const mouthW = Math.hypot(mouthRight.x - mouthLeft.x, mouthRight.y - mouthLeft.y);
    norms.push({
      noseX: nose.x,
      eyeAspect: (eyeAspectOf(pts, 36) + eyeAspectOf(pts, 42)) / 2,
      mouthOpen:
        mouthW > 0
          ? Math.hypot(mouthBottom.x - mouthTop.x, mouthBottom.y - mouthTop.y) / mouthW
          : 0,
      pts: normPts,
    });
  }
  if (norms.length < 4) return empty;

  const range = (values: number[]) => Math.max(...values) - Math.min(...values);
  const noseSwing = range(norms.map((n) => n.noseX));
  const mouthSwing = range(norms.map((n) => n.mouthOpen));

  // まばたき：目の開きが一度はっきり落ちて戻る（最大値からの相対低下）
  const aspects = norms.map((n) => n.eyeAspect);
  const aspectMax = Math.max(...aspects);
  const aspectMin = Math.min(...aspects);
  const blink = aspectMax > 0.16 && aspectMin < aspectMax * 0.62 && aspectMax - aspectMin > 0.07;

  // 非剛体な変化：正規化後ランドマークの各点の振れ幅（鼻・口・顎まわり）。
  // 平面を動かすだけなら正規化で消えて、検出ノイズ程度しか残らない
  const focusIdx = [30, 33, 48, 51, 54, 57, 8, 4, 12];
  let nonRigid = 0;
  for (const idx of focusIdx) {
    const xs = norms.map((n) => n.pts[idx]?.x ?? 0);
    const ys = norms.map((n) => n.pts[idx]?.y ?? 0);
    nonRigid = Math.max(nonRigid, Math.hypot(range(xs), range(ys)));
  }

  const alive =
    blink || noseSwing >= 0.11 || mouthSwing >= 0.13 || nonRigid >= 0.12;
  return {
    alive,
    frames: norms.length,
    spanMs,
    blink,
    noseSwing,
    nonRigid,
    mouthSwing,
  };
}
