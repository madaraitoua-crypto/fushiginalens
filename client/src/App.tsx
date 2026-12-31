// ふしぎなレンズ（非公式ファンサイト・非営利）
//
// 友達の顔を撮ると、取り憑いている妖怪が写る——「ふしぎなレンズ」を
// スマホで遊べるようにしたファンサイト。撮影・判定・結果画像の生成はすべてブラウザ内で完結し、
// 顔写真やカメラ映像がサーバーへ送られることはありません。残るのは
// 図鑑の記録（妖怪の種類・回数・日付）だけで、静的公開版では端末内に保存します。
//
// 妖怪の画像は許可証を確認するまで種族カラーのシルエット表示です。
// 差し替えは client/src/yokai.ts の YOKAI_IMAGE_URLS を埋めるだけです
// （結果・大辞典メダル・詳細・メダルゲット・保存画像すべて共通）。
// ロゴ画像とクレジット表記の差し替え枠は下の SITE_LOGO_IMAGE_URL /
// SITE_CREDIT / SITE_FOOTER_NOTE です。

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { getCollection, recordSighting, resetCollection } from "./collectionApi";
import { checkLiveness, detectFace, preloadFaceModel, type FaceBox } from "./faceDetect";
import {
  BADGES,
  ENMA,
  LEGACY_YOKAI,
  LEGEND_SEALS,
  POOL_IDS,
  ZERO_IDS,
  ZERO_YOKAI,
  RARITY_STARS,
  TRIBE_THEMES,
  YOKAI,
  YOKAI_BY_ID,
  yokaiImageUrl,
  type TribeTheme,
  type Yokai,
} from "./yokai";

type Screen = "home" | "choose" | "camera" | "scanning" | "result" | "zukan";
type Facing = "environment" | "user";
/** スキャン演出の段階：探す → タメ（収束＋静寂）→ 出現の爆発 */
type ScanPhase = "scan" | "tame" | "burst";

/* 音と映像で共有する演出タイムライン（ミリ秒）
   0〜1850: ピピッが速く・高くなるスキャン
   1850〜2400: タメ（静寂＋低い溜め音＋鼓動、光は中心へ収束）
   2400: ジャーン！全画面フラッシュで結果へ */
const TAME_AT_MS = 1850;
const BURST_AT_MS = 2400;
const SCAN_MS = BURST_AT_MS;

/* 公開向けの表記・差し替え枠。許可証を確認したらここだけ差し替える */
const SITE_NAME = "ふしぎなレンズ";
/**
 * ロゴ画像の差し替え枠：許可証確認後に画像URL（または import した
 * アセットのパス）を入れる。null のあいだは黄色プレート再現を表示し、
 * 読み込みに失敗したときもプレートにフォールバックする。
 * 画面（SiteLogoPlate）と保存画像（drawSiteLogo）の両方で共通。
 */
const SITE_LOGO_IMAGE_URL: string | null = null;
/**
 * クレジット表記の差し替え枠（フッターに表示）。
 * 許可証で指定された表記が分かるまでは今の文言のまま。
 */
const SITE_CREDIT =
  "本サイトは非公式のファンサイトです。公式とは関係ありません。";
const SITE_FOOTER_NOTE =
  "非公式ファンサイト（非営利）／写真は端末内だけで処理され、サーバーに保存されません";
/** 公開URLが決まったらここに入れる。シェア文面・コピーに自動で付く */
const SITE_URL = "https://madaraitoua-crypto.github.io/fushiginalens/";
const WELCOME_KEY = "husigi-lens-welcomed-v1";

/** あそびかた（初回案内とホームで共通） */
const HOW_STEPS = [
  {
    title: "友達の顔を枠に入れて撮影",
    body: "レンズを開くと「カメラで撮る」と「写真を選ぶ」の二択が出るよ。カメラなら丸いレンズの枠に顔が入るようにして、シャッターを押してね。「顔を少し動かしてね」と出たら、顔を少し左右に動かしてね。写真フォルダの写真を選んでも遊べるよ。顔が映ってないときや、イラスト・画面・印刷物の顔では妖怪は出てこないよ。",
  },
  {
    title: "取り憑いている妖怪が出現",
    body: "紫の光でスキャン…タメのあと、その人に取り憑いている妖怪がドーンと現れる！同じ人には同じ妖怪が取り憑いてるよ。",
  },
  {
    title: "妖怪メダルを集めよう",
    body: "新しい妖怪を撮ると妖怪メダルをゲット。持っている妖怪は出にくくなって、まだ持っていない妖怪が出やすくなるよ。全223体コンプリートを目指そう！",
  },
] as const;

/* ------------------------------------------------------------------ */
/* ウォッチの姿：初代は白い見た目に固定。全223種コンプリートの瞬間に  */
/* サプライズで零式（黒＋青）に変わり、追加妖怪が見えるようになる。   */
/* それまでは零式の存在も追加妖怪も、どこにも出さない。                */
/* ------------------------------------------------------------------ */

interface LensPalette {
  light: string;
  main: string;
  deep: string;
  accent: string;
}

const ZERO_SEEN_KEY = "husigi-lens-zero-seen-v1";
/** 旧版のレンズ色保存キー（色替え廃止に伴い消して白に戻す） */
const LEGACY_LENS_COLOR_KEY = "husigi-lens-color-v1";

/**
 * ウォッチ段階：全223種コンプリートで零式をゲットし、追加妖怪が見える
 * ようになる。将来の段階はこの配列と追加プール（yokai.ts の watchTier）を
 * 増やすだけで拡張できる。
 */
const WATCH_TIERS = [{ name: "妖怪ウォッチ" }, { name: "妖怪ウォッチ零式" }] as const;

/** 今のウォッチ段階（223種コンプリートで零式。既に集めている人は進化済み） */
function watchTierOf(speciesCount: number): number {
  return speciesCount >= YOKAI.length ? 1 : 0;
}

/** ウォッチの姿：初代=白＋赤、零式=黒＋青（色替えはなし） */
function watchPalette(tier: number): LensPalette {
  if (tier >= 1) return { light: "#525b6e", main: "#232733", deep: "#0d1017", accent: "#38d6f5" };
  return { light: "#ffffff", main: "#ffffff", deep: "#cfdff2", accent: "#e0233c" };
}

function localDateString(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/* 今日のお題：日付で決まる種族。その種族を激写するとお題クリア */
const QUEST_TRIBES = [
  "イサマシ族",
  "フシギ族",
  "ゴーケツ族",
  "プリチー族",
  "ポカポカ族",
  "ウスラカゲ族",
  "ブキミー族",
  "ニョロロン族",
].map((tribe) => ({ tribe, color: TRIBE_THEMES[tribe]?.deep ?? "#4c1d95" }));

function questForDate(dateStr: string) {
  let hash = 0;
  for (let i = 0; i < dateStr.length; i++) {
    hash = (Math.imul(hash, 31) + dateStr.charCodeAt(i)) >>> 0;
  }
  return QUEST_TRIBES[hash % QUEST_TRIBES.length] as (typeof QUEST_TRIBES)[number];
}

function formatDateShort(iso: string): string {
  const parts = iso.split("-").map(Number);
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  return `${m}/${d}`;
}

/* ------------------------------------------------------------------ */
/* 判定：写真の特徴から決まる（同じ人＝基本は同じ妖怪が取り憑いてる） */
/* 日付では変わらない。写真は端末内だけで処理し、特徴量も外に出さない */
/* ------------------------------------------------------------------ */

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image load failed"));
    img.src = src;
  });
}

interface JudgeContext {
  /** 妖怪IDごとの撮影回数（未登録は入っていない） */
  counts: ReadonlyMap<string, number>;
  noNewStreak: number;
  enmaJoined: boolean;
  /** ウォッチ段階（0=初代223体のみ、1=零式の追加妖怪も出現プールに入る） */
  watchTier: number;
}

/**
 * 写真の特徴量：中央（顔まわり）を10×10のマスに分け、各マスの
 * 明るさの分布と色み（暖色／緑っぽさ）を粗く数値化する。
 * ピクセルそのもののハッシュと違い、撮り直しの多少のブレ・明るさの
 * 違いでは特徴量が少ししか動かないので、同じ人は同じ妖怪になりやすい。
 */
const FEATURE_GRID = 10;
const FEATURE_DIM = FEATURE_GRID * FEATURE_GRID * 3 + 5;

async function photoFeatures(
  photoDataUrl: string,
  faceBox?: FaceBox,
): Promise<number[] | null> {
  const img = await loadImage(photoDataUrl);
  const px = FEATURE_GRID * 4;
  const canvas = document.createElement("canvas");
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  // 顔の位置が分かれば顔まわりを、無ければ中央の正方形を切り取って縮小。
  // 顔中心でそろえるので、撮る位置が少しずれても同じ人＝同じ特徴になる
  const imgW = img.naturalWidth;
  const imgH = img.naturalHeight;
  let side = Math.min(imgW, imgH) * 0.94;
  let sx = (imgW - side) / 2;
  let sy = (imgH - side) / 2;
  if (faceBox) {
    side = Math.min(
      Math.max(faceBox.width * imgW, faceBox.height * imgH) * 1.9,
      Math.min(imgW, imgH),
    );
    const cx = (faceBox.x + faceBox.width / 2) * imgW;
    const cy = (faceBox.y + faceBox.height / 2) * imgH;
    sx = Math.min(Math.max(cx - side / 2, 0), imgW - side);
    sy = Math.min(Math.max(cy - side / 2, 0), imgH - side);
  }
  ctx.drawImage(img, sx, sy, side, side, 0, 0, px, px);
  const data = ctx.getImageData(0, 0, px, px).data;

  // 10×10マスの平均色
  const cells: { r: number; g: number; b: number; lum: number }[] = [];
  let meanLum = 0;
  let meanR = 0;
  let meanG = 0;
  let meanB = 0;
  for (let gy = 0; gy < FEATURE_GRID; gy++) {
    for (let gx = 0; gx < FEATURE_GRID; gx++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          const i = ((gy * 4 + y) * px + (gx * 4 + x)) * 4;
          r += data[i] ?? 0;
          g += data[i + 1] ?? 0;
          b += data[i + 2] ?? 0;
        }
      }
      r /= 16;
      g /= 16;
      b /= 16;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      cells.push({ r, g, b, lum });
      meanLum += lum;
      meanR += r;
      meanG += g;
      meanB += b;
    }
  }
  const n = cells.length;
  meanLum /= n;
  meanR /= n;
  meanG /= n;
  meanB /= n;
  const lumStd = Math.sqrt(
    cells.reduce((sum, c) => sum + (c.lum - meanLum) ** 2, 0) / n,
  );

  const features: number[] = [];
  cells.forEach((c, idx) => {
    const gx = idx % FEATURE_GRID;
    const gy = Math.floor(idx / FEATURE_GRID);
    // 中央（顔）ほど重く、端（背景）は軽く
    const dx = (gx - (FEATURE_GRID - 1) / 2) / FEATURE_GRID;
    const dy = (gy - (FEATURE_GRID - 1) / 2) / FEATURE_GRID;
    const w = 0.45 + 0.55 * Math.exp(-(dx * dx + dy * dy) * 3.2);
    features.push(w * Math.tanh((c.lum - meanLum) / 85));
    features.push(w * Math.tanh((c.r - c.b) / 105));
    features.push(w * Math.tanh((c.g - (c.r + c.b) / 2) / 105));
  });
  // 全体の色み・明るさ・コントラスト
  const total = meanR + meanG + meanB + 1;
  features.push(((meanR / total) - 1 / 3) * 2.4);
  features.push(((meanG / total) - 1 / 3) * 2.4);
  features.push(((meanB / total) - 1 / 3) * 2.4);
  features.push(Math.tanh((meanLum - 128) / 150));
  features.push(Math.tanh(lumStd / 95));

  // 大きさをそろえる（判定スコアの分布を安定させる）
  const rms = Math.sqrt(
    features.reduce((sum, f) => sum + f * f, 0) / features.length,
  );
  if (rms < 1e-6) return null;
  return features.map((f) => (f / rms) * 0.55);
}

/** 妖怪ごとの固定の重み（IDから決定的に生成。似た特徴＝似たスコア） */
const weightCache = new Map<string, Float64Array>();
function yokaiWeights(id: string): Float64Array {
  const cached = weightCache.get(id);
  if (cached) return cached;
  let seed = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    seed ^= id.charCodeAt(i);
    seed = Math.imul(seed, 0x01000193);
  }
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const weights = new Float64Array(FEATURE_DIM);
  for (let i = 0; i < FEATURE_DIM; i++) {
    // 一様乱数の和で正規分布っぽく（分散1に正規化）
    weights[i] = (rand() + rand() + rand() + rand() - 2) * Math.sqrt(3);
  }
  weightCache.set(id, weights);
  return weights;
}

function projectionScore(features: number[], id: string): number {
  const weights = yokaiWeights(id);
  let sum = 0;
  for (let i = 0; i < FEATURE_DIM; i++) {
    sum += (features[i] ?? 0) * (weights[i] ?? 0);
  }
  return sum / Math.sqrt(FEATURE_DIM);
}

/**
 * 所持済み妖怪の出現重みの減衰：未登録は1、持っている妖怪は1/4から
 * 被り回数が増えるほどさらに出にくくなる（下限あり）。
 * ツチノコパンダ／エンマ大王の激レア枠と零式の追加妖怪にも同じ減衰を
 * 適用する。
 */
function ownedFactor(count: number): number {
  if (count <= 0) return 1;
  return Math.max(0.02, 0.25 * Math.pow(0.7, count - 1));
}

async function judgeYokai(
  photoDataUrl: string,
  judgeCtx: JudgeContext,
  faceBox?: FaceBox,
): Promise<Yokai> {
  const features = await photoFeatures(photoDataUrl, faceBox);
  if (!features) return YOKAI[0] as Yokai;
  const countOf = (id: string) => judgeCtx.counts.get(id) ?? 0;

  // 出現プールはウォッチ段階で決まる。初代では223体以外は影もヒントも出さず完全除外
  // No.94 トゲニャン・No.95 ワルニャンは、No.93 ジバニャンを登録するまで
  // 出現プールに入れない（天井の新規確定でも出ない）。登録後は通常通り出現する
  const jibanyanRegistered = countOf("jibanyan") > 0;
  const tsuchinokoRegistered = countOf("y189") > 0;
  const activePool = (
    judgeCtx.watchTier >= 1 ? [...YOKAI, ...ZERO_YOKAI] : YOKAI
  ).filter(
    (y) =>
      // レジェンド5体は通常出現しない（封印妖怪8体の登録でだけ解放）。
      // 天井・同じ顔・被り減衰・激レア枠のどれからも出ないようプール外に置く
      !y.isLegend &&
      // 宝石ニャン5体（No.219〜223）は今後のアップデートで出す予定のため、
      // 現時点ではレンズに現れない（天井・同じ顔・激レア枠でも出ない）
      !y.isJewel &&
      (jibanyanRegistered || (y.id !== "y094" && y.id !== "y095")) &&
      // No.190 フクリュウは No.189 ツチノコを登録するまで現れない
      // （天井の新規確定・同じ顔判定でも出ない）
      (tsuchinokoRegistered || y.id !== "y190"),
  );
  const undiscovered = activePool.filter((y) => countOf(y.id) === 0);
  // 天井：新規なしが15回続いたら次は新規確定（たまに違う妖怪が出る程度）
  const pity = judgeCtx.noNewStreak >= 15 && undiscovered.length > 0;

  // ツチノコパンダは激レア枠。通常キャラ1体あたりの平均出現率
  // （約0.45%）の約1000分の1（約0.00045%）になるよう、特徴スコアの
  // 閾値を2.44にした（スコア分布の標準偏差約0.55で上位約0.00045%）。
  // その人は撮り直しても基本ツチノコパンダが取り憑いてる。
  // ただし所持済みなら被り減衰で出にくくなり、他の妖怪が出やすくなる
  const legend = YOKAI_BY_ID.get("tsuchinokopanda");
  if (
    legend &&
    projectionScore(features, legend.id) > 2.44 &&
    !(pity && countOf(legend.id) > 0) &&
    Math.random() < ownedFactor(countOf(legend.id))
  ) {
    return legend;
  }
  // 仲間になった後はエンマ大王もごく稀（約0.3%）に現れる（被り減衰あり）
  if (
    judgeCtx.enmaJoined &&
    !pity &&
    projectionScore(features, ENMA.id) > 1.51 &&
    Math.random() < ownedFactor(countOf(ENMA.id))
  ) {
    return ENMA;
  }

  // 出現は確率抽選：顔の特徴との相性（スコア）を指数重みにし、
  // ランク補正と所持済み減衰を掛ける。相性が一番高い「本命」は
  // 重みを2倍にして、同じ人は撮り直しても基本は同じ妖怪が出るように
  // しつつ、持っている妖怪は減衰で出にくく、未登録が集まりやすくする。
  const pool = pity ? undiscovered : activePool.filter((y) => y.weight > 0);
  const affinity = pool.map((y) => projectionScore(features, y.id));
  const baseScore = pool.map(
    (y, i) =>
      (affinity[i] ?? 0) +
      0.12 * Math.log(Math.max(y.weight, 1) / 25) +
      // 零式の追加妖怪は新しいウォッチでよく見える（集めやすくする補正）
      ((y.watchTier ?? 0) >= 1 ? 0.15 : 0),
  );
  let baseIdx = 0;
  for (let i = 1; i < pool.length; i++) {
    if ((baseScore[i] ?? -Infinity) > (baseScore[baseIdx] ?? -Infinity)) baseIdx = i;
  }
  const maxAffinity = Math.max(...affinity);
  const weights = pool.map((y, i) => {
    const w =
      Math.exp(((affinity[i] ?? 0) - maxAffinity) / 0.06) *
      Math.sqrt(Math.max(y.weight, 1) / 25) *
      ownedFactor(countOf(y.id)) *
      ((y.watchTier ?? 0) >= 1 ? 8 : 1) *
      // No.189 ツチノコと No.190 フクリュウは滅多に出ないレア枠：
      // 抽選の重みを約10分の1にする（天井の新規確定でも同じ倍率。
      // 被り減衰・同じ顔の仕様はそのまま）
      (y.id === "y189" || y.id === "y190" ? 0.1 : 1) *
      (i === baseIdx ? 2 : 1);
    return w;
  });
  const total = weights.reduce((sum, w) => sum + w, 0);
  let roll = Math.random() * total;
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i] ?? 0;
    if (roll <= 0) return pool[i] as Yokai;
  }
  return pool[baseIdx] as Yokai;
}

/* ------------------------------------------------------------------ */
/* 音（公式音源は使わず WebAudio でシンセ生成。ミュート可能）          */
/* スマホの自動再生制限に合わせ、シャッター等のユーザー操作を起点に    */
/* AudioContext を生成・再開する。音量は控えめに。                     */
/* ------------------------------------------------------------------ */

let sharedAudio: AudioContext | null = null;

function ensureAudio(muted: boolean): AudioContext | null {
  if (muted) return null;
  try {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    if (!sharedAudio) sharedAudio = new AC();
    if (sharedAudio.state === "suspended") void sharedAudio.resume();
    return sharedAudio;
  } catch {
    return null;
  }
}

function tone(
  ac: AudioContext,
  freq: number,
  at: number,
  dur: number,
  type: OscillatorType = "sine",
  vol = 0.05,
  glideTo?: number,
  dest?: AudioNode,
  attack = 0.015,
) {
  const start = ac.currentTime + at;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, start + dur);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(vol, start + Math.min(attack, dur * 0.8));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain).connect(dest ?? ac.destination);
  osc.start(start);
  osc.stop(start + dur + 0.05);
}

/** シャッター音：短いノイズ＋カシャッというクリック */
function playShutter(muted: boolean) {
  const ac = ensureAudio(muted);
  if (!ac) return;
  try {
    const dur = 0.09;
    const buffer = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    }
    const src = ac.createBufferSource();
    src.buffer = buffer;
    const filter = ac.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 1200;
    const gain = ac.createGain();
    gain.gain.value = 0.12;
    src.connect(filter).connect(gain).connect(ac.destination);
    src.start();
    tone(ac, 2200, 0, 0.05, "square", 0.025);
    tone(ac, 1400, 0.07, 0.06, "square", 0.02);
  } catch {
    // 音が出なくても遊びは止めない
  }
}

/** ノイズの風切り音（出現の「シュワッ」）。filterFreq の推移で広がりを作る */
function noiseSweep(
  ac: AudioContext,
  at: number,
  dur: number,
  fromFreq: number,
  toFreq: number,
  vol = 0.05,
) {
  try {
    const start = ac.currentTime + at;
    const buffer = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource();
    src.buffer = buffer;
    const filter = ac.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(fromFreq, start);
    filter.frequency.exponentialRampToValueAtTime(toFreq, start + dur);
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(vol, start + dur * 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(filter).connect(gain).connect(ac.destination);
    src.start(start);
    src.stop(start + dur + 0.05);
  } catch {
    // 音が出なくても遊びは止めない
  }
}

/** 低い「ドン」という衝撃音（タメの鼓動と出現の着地） */
function thump(ac: AudioContext, at: number, vol = 0.09, from = 130) {
  tone(ac, from, at, 0.28, "sine", vol, 42);
}

/**
 * スキャン〜タメの音。映像のタイムラインと同期する：
 * ピピッがだんだん速く・高く → 一瞬の静寂 → 低い溜め音＋鼓動2回（タメ）。
 * 出現音そのものは結果遷移の瞬間に playAppear / playLegendFanfare が鳴らす。
 */
function playScan(muted: boolean) {
  const ac = ensureAudio(muted);
  if (!ac) return;
  // ピピッ：間隔が詰まり、音程が上がっていく（本家の電子音っぽく矩形波＋倍音）
  const beeps: Array<[number, number]> = [
    [880, 0],
    [932, 0.34],
    [988, 0.64],
    [1109, 0.9],
    [1245, 1.12],
    [1397, 1.3],
    [1568, 1.45],
    [1760, 1.57],
    [1976, 1.67],
    [2217, 1.75],
  ];
  for (const [freq, at] of beeps) {
    tone(ac, freq, at, 0.11, "square", 0.026);
    tone(ac, freq * 2, at, 0.07, "sine", 0.012);
  }
  // 上昇スイープ（光が集まっていく感じ）
  tone(ac, 380, 0, 1.8, "sine", 0.016, 1900);
  noiseSweep(ac, 0.9, 0.95, 600, 4200, 0.02);
  // ---- タメ（1.85秒〜）：ピピッが止み、静寂の中に低い溜め音と鼓動だけ ----
  const tame = TAME_AT_MS / 1000;
  tone(ac, 98, tame, 0.55, "sine", 0.05, 196); // 低く唸って上がる溜め
  tone(ac, 147, tame + 0.05, 0.5, "triangle", 0.022, 294);
  thump(ac, tame + 0.04, 0.1, 120); // ドクン
  thump(ac, tame + 0.3, 0.13, 140); // ドクン（強め）
  noiseSweep(ac, tame + 0.18, 0.37, 3200, 500, 0.028); // 光が吸い込まれる逆スイープ
}

/** 出現音：ジャーンという和音＋衝撃音＋キラキラの上昇音 */
function playAppear(muted: boolean) {
  const ac = ensureAudio(muted);
  if (!ac) return;
  thump(ac, 0, 0.14, 160);
  noiseSweep(ac, 0, 0.55, 500, 6500, 0.055);
  // ジャーン：厚みのある和音（わずかにデチューンした重ね）
  for (const freq of [523.25, 659.25, 783.99, 1046.5]) {
    tone(ac, freq, 0, 1.0, "triangle", 0.05);
    tone(ac, freq * 1.003, 0, 0.8, "sine", 0.028);
  }
  tone(ac, 261.63, 0, 1.0, "triangle", 0.04); // 低音の支え
  // キラキラの上昇アルペジオ
  [1318.5, 1568, 2093, 2637, 3136].forEach((freq, i) =>
    tone(ac, freq, 0.14 + i * 0.09, 0.4, "sine", 0.03),
  );
}

/** 「○○を激写した！」スタンプ音：シャッターのカシャッ＋ドン＋キラキラ */
function playGekishaStamp(muted: boolean) {
  playShutter(muted);
  const ac = ensureAudio(muted);
  if (!ac) return;
  thump(ac, 0.02, 0.15, 170);
  [1568, 2093, 2637].forEach((freq, i) =>
    tone(ac, freq, 0.08 + i * 0.07, 0.35, "sine", 0.032),
  );
}

/** ツチノコパンダ専用：ファンファーレ風のシンセ音（紫＋金の特別演出用） */
function playLegendFanfare(muted: boolean) {
  const ac = ensureAudio(muted);
  if (!ac) return;
  thump(ac, 0, 0.16, 180);
  noiseSweep(ac, 0, 0.8, 400, 8000, 0.06);
  const melody: Array<[number, number, number]> = [
    [523.25, 0, 0.22],
    [659.25, 0.18, 0.22],
    [783.99, 0.36, 0.22],
    [1046.5, 0.54, 0.6],
    [783.99, 1.18, 0.2],
    [1046.5, 1.4, 1.1],
  ];
  for (const [freq, at, dur] of melody) {
    tone(ac, freq, at, dur, "triangle", 0.06);
    tone(ac, freq / 2, at, dur, "sine", 0.035);
  }
  for (const freq of [523.25, 659.25, 783.99, 1046.5]) {
    tone(ac, freq, 1.4, 1.1, "triangle", 0.04);
  }
  [1568, 1976, 2349, 3136, 3951].forEach((freq, i) =>
    tone(ac, freq, 0.58 + i * 0.11, 0.45, "sine", 0.028),
  );
  [2093, 2637, 3136].forEach((freq, i) => tone(ac, freq, 1.45 + i * 0.12, 0.5, "sine", 0.026));
}

/**
 * 封印の鍵が開く音（シンセ生成）：メダルが飛ぶシュッ → 鍵穴にカチャッ →
 * 鎖がピキッと割れる音 → 小さなキラキラ。映像のタイミングに合わせる。
 */
function playSealUnlock(muted: boolean) {
  const ac = ensureAudio(muted);
  if (!ac) return;
  try {
    noiseSweep(ac, 0.2, 0.85, 700, 5200, 0.035); // メダルが飛ぶ
    tone(ac, 2600, 1.18, 0.06, "square", 0.03); // カチャッ
    tone(ac, 1750, 1.26, 0.07, "square", 0.026);
    noiseSweep(ac, 1.3, 0.22, 6500, 1800, 0.06); // 鎖がピキッと割れる
    tone(ac, 3200, 1.32, 0.12, "triangle", 0.03, 1400);
    thump(ac, 1.36, 0.07, 150); // 鎖が落ちるドン
    [2093, 2637, 3136].forEach((freq, i) =>
      tone(ac, freq, 1.5 + i * 0.09, 0.35, "sine", 0.026),
    );
  } catch {
    // 音が出なくても遊びは止めない
  }
}

/* ------------------------------------------------------------------ */
/* BGM（公式音源は使わず WebAudio シンセで作った自作ループ）            */
/* 明るくて少し不思議な8小節ループ：マリンバ風メロディ＋柔らかい      */
/* コードパッド＋キラキラのアルペジオ＋控えめなベース。                */
/* 最初のタップ／キー操作で開始し、スキャン中は音量を落として          */
/* 出現音が目立つようにする。ミュートで効果音とまとめて止まる。        */
/* ------------------------------------------------------------------ */

const BGM_STEP_SEC = 60 / 112 / 2; // テンポ112の8分音符
const BGM_STEPS = 64; // 8小節 × 8ステップ
const BGM_NORMAL_GAIN = 0.9;
const BGM_DUCK_GAIN = 0.16;

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** コード進行 C – Am – F – G – C – Am – Dm – G（bass=ルート、pad=和音） */
const BGM_CHORDS: Array<{ bass: number; pad: number[] }> = [
  { bass: 48, pad: [60, 64, 67, 71] }, // Cmaj7
  { bass: 45, pad: [57, 60, 64, 67] }, // Am7
  { bass: 41, pad: [57, 60, 65, 69] }, // Fmaj7
  { bass: 43, pad: [55, 59, 62, 65] }, // G7
  { bass: 48, pad: [60, 64, 67, 71] }, // Cmaj7
  { bass: 45, pad: [57, 60, 64, 67] }, // Am7
  { bass: 50, pad: [57, 62, 65, 69] }, // Dm7
  { bass: 43, pad: [55, 59, 62, 65] }, // G7
];

/** メロディ（MIDIノート、null=休符）。五音階中心で跳ねる自作フレーズ */
const BGM_MELODY: Array<number | null> = [
  76, null, 79, null, 81, 79, 76, null, // C
  81, null, 79, 76, 74, null, 76, null, // Am
  77, null, 81, null, 79, 77, 76, 74, // F
  74, null, 76, 79, 81, null, 79, null, // G
  76, null, 79, null, 84, 83, 81, 79, // C
  81, null, 79, 76, 74, 76, null, null, // Am
  77, null, 81, null, 79, 77, 76, 74, // Dm
  76, 74, 71, 74, 79, null, null, null, // G → ループ頭へ
];

let bgmGain: GainNode | null = null;
let bgmTimer: number | null = null;
let bgmStep = 0;
let bgmNextTime = 0;
let bgmDucked = false;
/** 一度でも再生が始まったか（タブ復帰時の再開判定用） */
let bgmWanted = false;

function rampBgmGain(target: number, seconds: number) {
  if (!bgmGain || !sharedAudio) return;
  const now = sharedAudio.currentTime;
  bgmGain.gain.cancelScheduledValues(now);
  bgmGain.gain.setValueAtTime(Math.max(bgmGain.gain.value, 0.0001), now);
  bgmGain.gain.exponentialRampToValueAtTime(Math.max(target, 0.0001), now + seconds);
}

function scheduleBgmStep(ac: AudioContext, step: number, at: number) {
  if (!bgmGain) return;
  const dest = bgmGain;
  const bar = Math.floor(step / 8) % BGM_CHORDS.length;
  const s = step % 8;
  const chord = BGM_CHORDS[bar];
  if (!chord) return;
  // コードパッド：小節の頭でふわっと
  if (s === 0) {
    for (const note of chord.pad) {
      tone(ac, midiToFreq(note), at, BGM_STEP_SEC * 8.4, "sine", 0.011, undefined, dest, 0.45);
    }
  }
  // ベース：ルート → 5度 → オクターブで跳ねる
  if (s === 0) tone(ac, midiToFreq(chord.bass), at, 0.5, "triangle", 0.05, undefined, dest);
  if (s === 4) tone(ac, midiToFreq(chord.bass + 7), at, 0.42, "triangle", 0.036, undefined, dest);
  if (s === 6) tone(ac, midiToFreq(chord.bass + 12), at, 0.3, "triangle", 0.02, undefined, dest);
  // キラキラのアルペジオ（裏拍で高音をひとつ）
  if (s % 2 === 1) {
    const arpIndex = [3, 2, 1, 2][Math.floor(s / 2)] ?? 2;
    const arpNote = chord.pad[arpIndex];
    if (arpNote !== undefined) {
      tone(ac, midiToFreq(arpNote + 12), at, 0.32, "sine", 0.013, undefined, dest);
    }
  }
  // 木琴っぽい小さな刻み
  if (s === 2 || s === 6) {
    tone(ac, 1318.5, at, 0.06, "sine", 0.007, undefined, dest);
  }
  // メロディ：マリンバ風（三角波＋1オクターブ上のきらめき）
  const melody = BGM_MELODY[step % BGM_STEPS];
  if (melody !== null && melody !== undefined) {
    tone(ac, midiToFreq(melody), at, 0.38, "triangle", 0.04, undefined, dest);
    tone(ac, midiToFreq(melody + 12), at, 0.24, "sine", 0.011, undefined, dest);
  }
}

/** BGM開始（ユーザー操作の中で呼ぶこと）。すでに流れていれば何もしない */
function startBgm() {
  bgmWanted = true;
  const ac = ensureAudio(false);
  if (!ac) return;
  try {
    if (!bgmGain) {
      bgmGain = ac.createGain();
      bgmGain.gain.value = 0.0001;
      bgmGain.connect(ac.destination);
    }
    rampBgmGain(bgmDucked ? BGM_DUCK_GAIN : BGM_NORMAL_GAIN, 0.7);
    if (bgmTimer !== null) return;
    bgmNextTime = Math.max(bgmNextTime, ac.currentTime + 0.06);
    const tick = () => {
      if (!sharedAudio || !bgmGain) return;
      // タブ非表示などで遅れたら現在時刻に追いつく（音の塊を防ぐ）
      if (bgmNextTime < sharedAudio.currentTime) {
        bgmNextTime = sharedAudio.currentTime + 0.05;
      }
      while (bgmNextTime < sharedAudio.currentTime + 0.35) {
        scheduleBgmStep(sharedAudio, bgmStep, bgmNextTime - sharedAudio.currentTime);
        bgmStep = (bgmStep + 1) % BGM_STEPS;
        bgmNextTime += BGM_STEP_SEC;
      }
    };
    tick();
    bgmTimer = window.setInterval(tick, 100);
  } catch {
    // 音が出なくても遊びは止めない
  }
}

/** BGM停止（ミュート時）。フェードアウトしてスケジューラも止める */
function stopBgm() {
  bgmWanted = false;
  if (bgmTimer !== null) {
    window.clearInterval(bgmTimer);
    bgmTimer = null;
  }
  rampBgmGain(0.0001, 0.25);
}

/** タブが隠れたときの一時停止（戻ったら再開できるよう wanted は残す） */
function pauseBgm() {
  if (bgmTimer !== null) {
    window.clearInterval(bgmTimer);
    bgmTimer = null;
  }
  rampBgmGain(0.0001, 0.2);
}

function resumeBgmIfWanted(muted: boolean) {
  if (bgmWanted && !muted) startBgm();
}

/** スキャン中はBGMを小さくして出現音を目立たせる */
function setBgmDucked(ducked: boolean) {
  bgmDucked = ducked;
  if (bgmTimer !== null) {
    rampBgmGain(ducked ? BGM_DUCK_GAIN : BGM_NORMAL_GAIN, ducked ? 0.3 : 0.9);
  }
}

/* ------------------------------------------------------------------ */
/* 見た目の部品                                                        */
/* ------------------------------------------------------------------ */

/** 種族マーク風の小さな記号（自作。公式の種族マークは使わない） */
const TRIBE_MARK: Record<string, string> = {
  "イサマシ族": "勇",
  "フシギ族": "幻",
  "ゴーケツ族": "力",
  "プリチー族": "愛",
  "ポカポカ族": "温",
  "ウスラカゲ族": "影",
  "ブキミー族": "闇",
  "ニョロロン族": "波",
  "エンマ族": "王",
};

/** レジェンド／宝石ニャン（No.219〜223）／ツチノコパンダ／エンマ大王は特別メダル */
function isSpecialMedal(yokai: Yokai): boolean {
  return (
    yokai.isLegend === true ||
    yokai.id === "enma" ||
    yokai.id === "tsuchinokopanda" ||
    (yokai.no !== null && yokai.no >= 219)
  );
}

/**
 * 妖怪メダル（CSS描画。公式・参考サイトのメダル画像は使わない）：
 * 銀色の太い縁（メタリック＋刻み目＋光沢）→ 内側は種族カラーの円に
 * シルエット、下部に名前帯、左下に種族マーク、右下にランク。
 * 登録済みメダルは撮影回数やレア度で色を変えず銀縁に固定し、
 * シークレット枠のエンマ大王だけ金縁の特別メダル。
 * 未登録は銀縁のまま内側が灰色で「？？？」。
 */

/** レジェンド／宝石ニャン／ツチノコパンダは金・虹色の特別テーマ */
const SPECIAL_THEME: TribeTheme = {
  color: "#e6b93d",
  deep: "#9a6a00",
  light: "#fff3c4",
  ink: "#4d3600",
};
/** エンマ大王は金＋黒の特別テーマ */
const ENMA_THEME: TribeTheme = {
  color: "#d4a017",
  deep: "#171321",
  light: "#ffe9a8",
  ink: "#171321",
};
/** 未登録は灰色（種族を明かさない） */
const UNDISCOVERED_THEME: TribeTheme = {
  color: "#93a5b8",
  deep: "#5f7186",
  light: "#eef2f6",
  ink: "#33475c",
};

/**
 * 結果画面の背景などに使うテーマ。
 * 通常は種族カラー（イサマシ=赤、フシギ=黄色…）、特別枠は金色、
 * エンマ大王は金＋黒。未登録は灰色。
 * （メダル自体の内円は種族カラー、縁は銀縁固定）
 */
function themeFor(yokai: Yokai, discovered = true): TribeTheme {
  if (!discovered) return UNDISCOVERED_THEME;
  if (yokai.id === "enma") return ENMA_THEME;
  if (isSpecialMedal(yokai)) return SPECIAL_THEME;
  return TRIBE_THEMES[yokai.tribe] ?? { color: yokai.color, deep: yokai.color, light: "#ffffff", ink: "#ffffff" };
}

function hexToRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** 種族カラーの背景（淡い光→種族カラー→濃い色＋横縞）。結果・詳細などで共通 */
function tribeBackground(theme: TribeTheme): string {
  return [
    "repeating-linear-gradient(0deg, rgba(255,255,255,0.07) 0 2px, rgba(255,255,255,0) 2px 7px)",
    `radial-gradient(95% 70% at 50% 0%, ${hexToRgba(theme.light, 0.95)} 0%, ${hexToRgba(theme.light, 0)} 55%)`,
    `linear-gradient(180deg, ${theme.color} 0%, ${theme.deep} 88%)`,
  ].join(", ");
}

/** 種族カラーの放射光（メダルの後ろでゆっくり回る） */
function TribeRays({ theme, className = "" }: { theme: TribeTheme; className?: string }) {
  return (
    <div
      className={`anim-rays pointer-events-none absolute rounded-full ${className}`}
      style={{
        background: `repeating-conic-gradient(from 0deg, ${hexToRgba(theme.light, 0.85)} 0deg 9deg, ${hexToRgba(theme.color, 0)} 9deg 24deg)`,
        maskImage: "radial-gradient(circle, black 0%, black 52%, transparent 72%)",
        WebkitMaskImage: "radial-gradient(circle, black 0%, black 52%, transparent 72%)",
      }}
      aria-hidden="true"
    />
  );
}

/**
 * 妖怪の姿の共通画像枠。差し替え画像（yokai.ts の YOKAI_IMAGE_URLS）が
 * 設定されていればそれを表示し、未設定・読み込み失敗のときは fallback
 * （種族カラーのシルエット）を表示する。結果画面とメダル（大辞典・
 * 詳細・メダルゲット演出）で共通。保存画像も同じ yokaiImageUrl を使う。
 */
function YokaiArt({
  yokai,
  enabled = true,
  imgClassName = "",
  imgStyle,
  fallback,
}: {
  yokai: Yokai;
  /** false のあいだは画像を出さず fallback（未登録メダル等） */
  enabled?: boolean;
  imgClassName?: string;
  imgStyle?: CSSProperties;
  fallback: ReactNode;
}) {
  const url = enabled ? yokaiImageUrl(yokai) : null;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!url || failedUrl === url) return <>{fallback}</>;
  return (
    <img
      src={url}
      alt=""
      className={imgClassName}
      style={imgStyle}
      onError={() => setFailedUrl(url)}
    />
  );
}

function YokaiMedal({
  yokai,
  discovered = true,
  badges = true,
  className = "",
}: {
  yokai: Yokai;
  discovered?: boolean;
  badges?: boolean;
  className?: string;
}) {
  // 縁：登録済みは銀縁に固定（撮影回数・レア度で変えない）。
  // シークレット枠のエンマ大王（登録後）だけ金縁の特別枠
  const goldFrame = discovered && yokai.id === "enma";
  const frameLight = goldFrame ? "#ffe9a8" : "#eef2f6";
  const frameDark = goldFrame ? "#b8860b" : "#93a5b8";
  const ring = !discovered
    ? "conic-gradient(from 210deg, #f8fafc, #b8c4d0, #eef2f6, #93a5b8, #f8fafc)"
    : goldFrame
      ? "conic-gradient(from 210deg, #fff3c4, #e6b93d, #ffe9a8, #b8860b, #fff3c4)"
      : "conic-gradient(from 210deg, #ffffff, #c3d0dd, #f4f8fc, #8fa3b8, #ffffff)";
  // 内円：種族カラー（イサマシ=赤、フシギ=黄色…）。エンマ大王は
  // エンマ族カラー（金→黒）、未登録は灰色のまま
  const theme =
    TRIBE_THEMES[yokai.tribe] ??
    ({ color: yokai.color, deep: yokai.color, light: "#ffffff", ink: "#ffffff" } as TribeTheme);
  const face = !discovered
    ? "radial-gradient(circle at 38% 30%, #eef2f6 0%, #c3cedb 55%, #93a5b8 100%)"
    : yokai.id === "enma"
      ? "radial-gradient(circle at 38% 28%, #fff3c4 0%, #d4a017 46%, #171321 100%)"
      : `radial-gradient(circle at 38% 30%, ${theme.light} 0%, ${theme.color} 58%, ${theme.deep} 100%)`;
  const bandName = discovered ? yokai.name : "？？？";
  // シークレット枠は未登録の間、正体が分かるシルエットの形も出さない
  const silhouettePath =
    !discovered && yokai.id === "enma"
      ? "M50 8 Q82 8 86 42 Q89 72 68 86 Q50 95 32 86 Q11 72 14 42 Q18 8 50 8 Z"
      : yokai.silhouette;
  const bandFont = Math.min(11, 55 / Math.max(bandName.length, 1));
  return (
    <div
      className={`yokai-medal ${className}`}
      style={
        {
          "--medal": frameLight,
          "--medal-dark": frameDark,
          "--medal-ring": ring,
          "--medal-face": face,
        } as CSSProperties
      }
      role="img"
      aria-label={discovered ? `${yokai.name}の妖怪メダル` : "未登録の妖怪メダル"}
    >
      <div className="yokai-medal-ring" aria-hidden="true" />
      <div className="yokai-medal-face" aria-hidden="true">
        <YokaiArt
          yokai={yokai}
          enabled={discovered}
          imgClassName="h-full w-full object-cover"
          fallback={
            <svg viewBox="0 0 100 100" className="mb-[16%] h-[76%] w-[76%]" aria-hidden="true">
              <path
                d={silhouettePath}
                fill={
                  !discovered
                    ? "#7d8b99"
                    : theme.ink === "#ffffff"
                      ? "#ffffff"
                      : "rgba(20,39,92,0.88)"
                }
                opacity={discovered ? 0.94 : 0.45}
              />
            </svg>
          }
        />
        {!discovered && <span className="yokai-medal-question">？</span>}
        <span
          className="yokai-medal-gloss"
          style={{ opacity: discovered ? 0.9 : 0.4 }}
        />
        {badges && (
          <span
            className="yokai-medal-nameband"
            style={{ fontSize: `${bandFont}cqw` }}
          >
            {bandName}
          </span>
        )}
      </div>
      {badges && (
        <>
          <span
            className="yokai-medal-mark"
            style={{
              backgroundColor: discovered ? theme.color : "#8aa3b8",
              color: discovered ? theme.ink : "#ffffff",
              textShadow:
                theme.ink === "#ffffff"
                  ? "0 1px 0 rgba(20,39,92,.8), 1px 0 0 rgba(20,39,92,.55), -1px 0 0 rgba(20,39,92,.55)"
                  : "0 1px 0 rgba(255,255,255,.55)",
            }}
            aria-hidden="true"
          >
            {discovered ? (TRIBE_MARK[yokai.tribe] ?? "妖") : "？"}
          </span>
          <span className="yokai-medal-rank" aria-hidden="true">
            {discovered ? yokai.rank : "？"}
          </span>
        </>
      )}
    </div>
  );
}

/** 鍵（錠）のSVG。open のときツルが開いた姿になる */
function SealLockIcon({
  open = false,
  className = "",
  style,
}: {
  open?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      viewBox="0 0 30 36"
      className={`${open ? "seal-lock--open " : ""}${className}`}
      style={style}
      aria-hidden="true"
    >
      <path
        className="seal-shackle"
        d="M8 17 V11 a7 7 0 0 1 14 0 V17"
        fill="none"
        stroke={open ? "#f5c542" : "#cbd5e1"}
        strokeWidth="4.5"
        strokeLinecap="round"
      />
      <rect
        x="3"
        y="16"
        width="24"
        height="18"
        rx="4"
        fill={open ? "#ffd94d" : "#94a3b8"}
        stroke="#2b3444"
        strokeWidth="2.4"
      />
      <circle cx="15" cy="23" r="3.2" fill="#2b3444" />
      <rect x="13.7" y="23" width="2.6" height="6" rx="1.3" fill="#2b3444" />
    </svg>
  );
}

/**
 * レジェンド封印の檻シーン（CSS 3D）。
 * 檻の中のレジェンドに鎖と鍵が8つ付いていて、開いた数だけ鎖が外れている。
 * animateNewest のとき、メダルが鍵穴へ飛んで入り、
 * 鎖がピキッと割れて1本外れる。8つ全部開くと扉が開いてレジェンドが出てくる。
 * 封印妖怪がどれかは事前に分からない表示のままにする：飛ぶメダルに
 * 本人を出すのは、新規ゲット直後の結果画面（flyingMedal 指定時）だけ。
 * それ以外は特定できない無地の銀縁メダル（？）を飛ばす。
 */
function LegendSealScene({
  opened,
  legend = null,
  animateNewest = false,
  flyingMedal = null,
  muted = true,
  className = "",
}: {
  /** 開いている鍵の数（0〜8） */
  opened: number;
  /** 解放済み／解放の瞬間だけレジェンド本人を出す。封印中は null（？？？） */
  legend?: Yokai | null;
  animateNewest?: boolean;
  /** ゲット直後だけ：鍵穴へ飛ぶ、ゲットした妖怪本人のメダル */
  flyingMedal?: Yokai | null;
  muted?: boolean;
  className?: string;
}) {
  const total = 8;
  const newest = animateNewest ? opened - 1 : -1;
  const allOpen = opened >= total;
  const playedRef = useRef(false);
  useEffect(() => {
    if (!animateNewest || playedRef.current) return;
    playedRef.current = true;
    playSealUnlock(muted);
    if (allOpen) {
      const t = setTimeout(() => playLegendFanfare(muted), 2350);
      return () => clearTimeout(t);
    }
  }, [animateNewest, allOpen, muted]);
  return (
    <div
      className={`seal-scene ${className}`}
      role="img"
      aria-label={
        allOpen && legend
          ? `封印が解けて${legend.name}が檻から出てきた`
          : `レジェンド妖怪の封印。鍵が${opened}/${total}開いている`
      }
    >
      <div className="seal-cage aspect-[4/3] w-full">
        <div className="seal-floor" aria-hidden="true" />
        <div className="seal-inside">
          <div className={allOpen && animateNewest ? "seal-emerge" : "seal-sway"}>
            {legend ? (
              <YokaiMedal yokai={legend} discovered={allOpen} className="h-28 w-28 sm:h-32 sm:w-32" />
            ) : (
              <div
                className="flex h-28 w-28 items-center justify-center rounded-full border-4 border-[#93a5b8] text-4xl font-black text-[#e2e8f0] shadow-[inset_0_0_24px_rgba(0,0,0,0.55)] sm:h-32 sm:w-32"
                style={{
                  background:
                    "radial-gradient(circle at 38% 30%, #64748b 0%, #334155 58%, #1e293b 100%)",
                }}
                aria-hidden="true"
              >
                ？？？
              </div>
            )}
          </div>
        </div>
        <div
          className={`seal-door ${allOpen ? (animateNewest ? "seal-door--opening" : "seal-door--open") : ""}`}
          aria-hidden="true"
        />
        {Array.from({ length: total }, (_, i) => {
          const isOpened = i < opened;
          const isNewest = i === newest;
          const lockLeft = i % 2 === 0 ? "38%" : "62%";
          return (
            <div
              key={i}
              className={`seal-chain-row ${isNewest ? "seal-chain-row--new" : isOpened ? "seal-chain-row--opened" : ""}`}
              style={{ top: `${7 + i * 11.5}%` }}
              aria-hidden="true"
            >
              <span className="seal-chain-half seal-chain-half--l" />
              <span className="seal-chain-half seal-chain-half--r" />
              {isNewest && <span className="seal-crack-flash" style={{ left: lockLeft }} />}
              <SealLockIcon
                open={isOpened}
                className={`seal-lock ${isNewest ? "seal-lock--new" : isOpened ? "seal-lock--open" : ""}`}
                style={{ left: lockLeft }}
              />
              {isNewest && (
                <span className="seal-medal-fly" style={{ left: lockLeft }}>
                  {flyingMedal ? (
                    <YokaiMedal yokai={flyingMedal} badges={false} className="h-full w-full" />
                  ) : (
                    <span
                      className="flex h-full w-full items-center justify-center rounded-full border-[3px] border-[#f8fafc] text-lg font-black text-[#33475c] shadow-[0_0_0_3px_#93a5b8]"
                      style={{
                        background:
                          "radial-gradient(circle at 38% 30%, #ffffff 0%, #dbe4ee 55%, #93a5b8 100%)",
                      }}
                    >
                      ？
                    </span>
                  )}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 鍵8つの進捗（開いた数だけ。封印妖怪は特定できない） */
function SealLockProgress({ opened, total = 8 }: { opened: number; total?: number }) {
  return (
    <span
      className="inline-flex items-center gap-0.5"
      role="img"
      aria-label={`封印の鍵 ${opened}/${total} 開いている`}
    >
      {Array.from({ length: total }, (_, i) => (
        <SealLockIcon
          key={i}
          open={i < opened}
          className={`h-6 w-5 ${i < opened ? "" : "opacity-45 saturate-0"}`}
        />
      ))}
    </span>
  );
}

function LensRings({
  className = "",
  fast = false,
  purple = false,
}: {
  className?: string;
  fast?: boolean;
  purple?: boolean;
}) {
  const main = purple ? "#a855f7" : "var(--accent)";
  const sub = purple ? "#e9d5ff" : "var(--yellow)";
  return (
    <svg viewBox="0 0 200 200" className={className} aria-hidden="true">
      <g className={fast ? "anim-lens-spin" : "anim-lens-spin-slow"} style={{ transformOrigin: "100px 100px" }}>
        <circle cx="100" cy="100" r="94" fill="none" stroke={main} strokeWidth="7" strokeDasharray="26 14" strokeLinecap="round" />
      </g>
      <g className={fast ? "anim-lens-spin-rev" : "anim-lens-spin-slow"} style={{ transformOrigin: "100px 100px", animationDirection: fast ? undefined : "reverse" }}>
        <circle cx="100" cy="100" r="76" fill="none" stroke={sub} strokeWidth="6" strokeDasharray="4 12" strokeLinecap="round" />
      </g>
      <circle cx="100" cy="100" r="60" fill="none" stroke={main} strokeWidth="3" opacity="0.6" />
    </svg>
  );
}

/** 紫の光の粒子（出現時）。legend のときは金色も混ざる */
function LightParticles({ legend = false }: { legend?: boolean }) {
  const spots = [
    { left: "10%", bottom: "18%", size: 22, delay: "0s", gold: false },
    { left: "26%", bottom: "10%", size: 15, delay: "0.15s", gold: true },
    { left: "44%", bottom: "22%", size: 26, delay: "0.05s", gold: false },
    { left: "62%", bottom: "12%", size: 16, delay: "0.3s", gold: false },
    { left: "78%", bottom: "24%", size: 24, delay: "0.1s", gold: true },
    { left: "88%", bottom: "14%", size: 14, delay: "0.4s", gold: false },
    { left: "54%", bottom: "8%", size: 18, delay: "0.5s", gold: true },
  ];
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {spots.map((s, i) => (
        <span
          key={i}
          className="anim-particle absolute"
          style={{
            left: s.left,
            bottom: s.bottom,
            fontSize: s.size,
            animationDelay: s.delay,
            color: legend && s.gold ? "#ffd54a" : "#d8b4fe",
            textShadow: `0 0 12px ${legend && s.gold ? "rgba(255,213,74,0.95)" : "rgba(168,85,247,0.95)"}`,
          }}
        >
          ✦
        </span>
      ))}
    </div>
  );
}

/**
 * 全画面の紫の光。スキャン中は霧と放射光が四隅まで広がり、
 * タメでは中心へ収束して暗くなり、出現の瞬間に全画面が発光する。
 * 点滅は穏やかに（長時間見ても疲れない濃さ）。
 */
function FullScreenAura({ phase, legend = false }: { phase: ScanPhase; legend?: boolean }) {
  const twinkles = [
    { left: "6%", top: "8%", size: 20, delay: "0s" },
    { left: "88%", top: "6%", size: 24, delay: "0.4s" },
    { left: "12%", top: "86%", size: 22, delay: "0.8s" },
    { left: "90%", top: "82%", size: 18, delay: "0.2s" },
    { left: "50%", top: "4%", size: 15, delay: "0.6s" },
    { left: "4%", top: "48%", size: 16, delay: "1s" },
    { left: "94%", top: "44%", size: 20, delay: "0.5s" },
    { left: "46%", top: "94%", size: 17, delay: "0.9s" },
  ];
  const gold = "rgba(255,213,74,";
  const purple = "rgba(168,85,247,";
  return (
    <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden" aria-hidden="true">
      {phase !== "burst" && (
        <>
      {/* 紫の霧：画面全体を包む */}
      <div
        className="anim-fog absolute -inset-[12%]"
        style={{
          background: [
            `radial-gradient(55% 45% at 50% 42%, ${purple}0.34) 0%, ${purple}0) 70%)`,
            `radial-gradient(45% 38% at 0% 0%, ${purple}0.4) 0%, ${purple}0) 70%)`,
            `radial-gradient(45% 38% at 100% 0%, ${purple}0.4) 0%, ${purple}0) 70%)`,
            `radial-gradient(50% 42% at 0% 100%, ${purple}0.42) 0%, ${purple}0) 72%)`,
            `radial-gradient(50% 42% at 100% 100%, ${legend ? gold : purple}0.4) 0%, ${purple}0) 72%)`,
          ].join(", "),
          opacity: phase === "tame" ? 0.45 : 1,
          transition: "opacity 0.45s ease",
        }}
      />
      {/* 放射光：中心から四隅へ。タメで収束する */}
      <div
        className={`absolute inset-0 grid place-items-center ${
          phase === "tame" ? "anim-converge" : ""
        }`}
        style={{ opacity: phase === "tame" ? 0.5 : 0.85, transition: "opacity 0.45s ease" }}
      >
        <div
          className="anim-rays aspect-square w-[190vmax] shrink-0 rounded-full"
          style={{
            marginTop: "-16vh",
            background: `repeating-conic-gradient(from 0deg, ${purple}0.16) 0deg 7deg, ${purple}0) 7deg 22deg)`,
            maskImage: "radial-gradient(circle, transparent 0%, black 18%, black 55%, transparent 72%)",
            WebkitMaskImage:
              "radial-gradient(circle, transparent 0%, black 18%, black 55%, transparent 72%)",
          }}
        />
      </div>
      {/* 四隅のきらめき */}
      {twinkles.map((s, i) => (
        <span
          key={i}
          className="anim-twinkle absolute"
          style={{
            left: s.left,
            top: s.top,
            fontSize: s.size,
            animationDelay: s.delay,
            color: legend && i % 2 === 0 ? "#ffd54a" : "#e9d5ff",
            textShadow: `0 0 14px ${legend && i % 2 === 0 ? "rgba(255,213,74,0.95)" : "rgba(168,85,247,0.95)"}`,
            opacity: phase === "tame" ? 0.3 : undefined,
            transition: "opacity 0.4s ease",
          }}
        >
          ✦
        </span>
      ))}
        </>
      )}
      {/* タメ：周りが暗くなり、中心の光だけが溜まる */}
      {phase === "tame" && (
        <>
          <div
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(60% 50% at 50% 42%, rgba(46,16,101,0) 0%, rgba(46,16,101,0.42) 78%, rgba(30,8,70,0.62) 100%)",
            }}
          />
          <div className="absolute left-1/2 top-[42%] -translate-x-1/2 -translate-y-1/2">
            <div
              className="anim-core-charge h-44 w-44 rounded-full"
              style={{
                background: `radial-gradient(circle, rgba(255,255,255,0.95) 0%, rgba(233,213,255,0.85) 22%, ${purple}0.55) 48%, ${purple}0) 72%)`,
              }}
            />
          </div>
        </>
      )}
      {/* 出現：全画面フラッシュ＋衝撃波 */}
      {phase === "burst" && (
        <>
          <div
            className="anim-burst-flash absolute inset-0"
            style={{
              background: legend
                ? `radial-gradient(90% 80% at 50% 45%, rgba(255,255,255,0.98) 0%, ${gold}0.85) 30%, ${purple}0.8) 62%, rgba(124,58,237,0.35) 100%)`
                : `radial-gradient(90% 80% at 50% 45%, rgba(255,255,255,0.98) 0%, rgba(233,213,255,0.9) 32%, ${purple}0.78) 66%, rgba(124,58,237,0.3) 100%)`,
            }}
          />
          <div
            className="anim-shockwave absolute left-1/2 top-[42%] aspect-square w-[70vmin] rounded-full border-[6px]"
            style={{ borderColor: legend ? "rgba(255,213,74,0.9)" : "rgba(216,180,254,0.9)" }}
          />
        </>
      )}
    </div>
  );
}

/** 3DSのヒンジ（上画面と下画面のつなぎ目） */
function Hinge() {
  return (
    <div className="hinge" aria-hidden="true">
      <span className="hinge-dot" />
    </div>
  );
}

/**
 * サイト名ロゴ：差し替え枠 SITE_LOGO_IMAGE_URL が設定されていればその
 * 画像を表示し、未設定・読み込み失敗のときは黄色い横長プレート
 * （ドット模様・両端のネジ飾り・光沢）の上に「ふしぎな」青＋
 * 「レンズ」オレンジの丸く太い二重縁取り文字を CSS で再現する
 * （.site-logo-plate）。font-size は className で渡し、プレートの
 * 余白やネジ・ロゴ画像の高さは em で比例する。
 */
function SiteLogoPlate({ className = "" }: { className?: string }) {
  const [logoFailed, setLogoFailed] = useState(false);
  if (SITE_LOGO_IMAGE_URL && !logoFailed) {
    return (
      <img
        src={SITE_LOGO_IMAGE_URL}
        alt={SITE_NAME}
        className={className}
        style={{ height: "1.62em", width: "auto", maxWidth: "100%", objectFit: "contain" }}
        onError={() => setLogoFailed(true)}
      />
    );
  }
  return (
    <span className={`site-logo-plate ${className}`}>
      <span className="site-logo-screw site-logo-screw--left" aria-hidden="true" />
      <span className="site-logo-text">
        <span className="site-logo-blue">ふしぎな</span>
        <span className="site-logo-orange">レンズ</span>
      </span>
      <span className="site-logo-screw site-logo-screw--right" aria-hidden="true" />
    </span>
  );
}

/**
 * 文字盤の刻み（真円に沿ってSVGで描く）。
 * 初代は参考の玩具写真に寄せ、黒地リングにピンク・緑・青・紫の
 * 4色アークを置く（数字なし）。スキャン中はアークがゆっくり回る。
 * 零式は従来通り水色の数字になる。
 */
function WatchTicks({
  tier = 0,
  accent = "#e0233c",
  spin = false,
}: {
  tier?: number;
  accent?: string;
  spin?: boolean;
}) {
  if (tier < 1) {
    const arcs = [
      { color: "#e58bb1", offset: -64.5 }, // ピンク（上）
      { color: "#69b96a", offset: 10.5 }, // 緑（右）
      { color: "#4aa3df", offset: -14.5 }, // 青（下）
      { color: "#9a7bc8", offset: -39.5 }, // 紫（左）
    ];
    return (
      <svg
        viewBox="0 0 100 100"
        className={`watch-ticks ${spin ? "watch-arcs--spin" : ""}`}
        aria-hidden="true"
      >
        <circle cx="50" cy="50" r="45.2" fill="none" stroke="#20242c" strokeWidth="7.4" />
        {arcs.map((a) => (
          <circle
            key={a.color}
            className="watch-arc"
            cx="50"
            cy="50"
            r="45.2"
            fill="none"
            stroke={a.color}
            strokeWidth="5.8"
            pathLength={100}
            strokeDasharray="21 79"
            style={{ "--arc-offset": a.offset, strokeDashoffset: a.offset } as CSSProperties}
          />
        ))}
      </svg>
    );
  }
  const ticks = Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * Math.PI * 2;
    const major = i % 4 === 0;
    const rOuter = 48;
    const rInner = major ? 45.8 : 46.8;
    return {
      x1: 50 + Math.cos(a) * rInner,
      y1: 50 + Math.sin(a) * rInner,
      x2: 50 + Math.cos(a) * rOuter,
      y2: 50 + Math.sin(a) * rOuter,
      major,
    };
  });
  const marks = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    const r = 43.4;
    return {
      x: 50 + Math.cos(a) * r,
      y: 50 + Math.sin(a) * r,
      label: String(i === 0 ? 12 : i),
    };
  });
  return (
    <svg viewBox="0 0 100 100" className="watch-ticks" aria-hidden="true">
      {ticks.map((t, i) => (
        <line
          key={i}
          x1={t.x1}
          y1={t.y1}
          x2={t.x2}
          y2={t.y2}
          stroke={t.major ? accent : "#8aa3c8"}
          strokeWidth={t.major ? 1.6 : 0.9}
          strokeLinecap="round"
        />
      ))}
      {marks.map((m, i) => (
        <text
          key={i}
          x={m.x}
          y={m.y}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={4.6}
          fontWeight="900"
          fill={accent}
          stroke="#14275c"
          strokeWidth={0.35}
          style={{ paintOrder: "stroke" }}
        >
          {m.label}
        </text>
      ))}
    </svg>
  );
}

/**
 * ホームの初代ウォッチ文字盤：黒地にピンク・緑・青・紫が渦巻き状に
 * 分かれた4色＋白い針2本＋下部の透明メダルガイド（自作SVG）。
 * 参考画像そのものは使わない。
 */
function WatchFaceSwirl() {
  const sector =
    "M50 50 C40 38 38 20 46 6.5 A44 44 0 0 1 90 38 C74 36 60 42 50 50 Z";
  const colors = ["#e58bb1", "#69b96a", "#4aa3df", "#9a7bc8"];
  return (
    <span className="watch-face-swirl" aria-hidden="true">
      <svg viewBox="0 0 100 100" className="h-full w-full">
        <circle cx="50" cy="50" r="50" fill="#14181f" />
        {colors.map((c, i) => (
          <path key={c} d={sector} fill={c} transform={`rotate(${i * 90} 50 50)`} />
        ))}
        {/* 白い針：短針は3時方向、長針は11時方向（ゆっくり回る） */}
        <line x1="50" y1="50" x2="67" y2="50" stroke="#ffffff" strokeWidth="5.8" strokeLinecap="round" />
        <g className="watch-hand-min">
          <line x1="50" y1="50" x2="37" y2="25" stroke="#ffffff" strokeWidth="3.4" strokeLinecap="round" />
          <polygon points="37,25 31.5,29 40,33.5" fill="#ffffff" />
        </g>
        <circle cx="50" cy="50" r="3.6" fill="#ffffff" stroke="#14181f" strokeWidth="1.4" />
        {/* 透明なメダルガイド（左右のレール＋横バー） */}
        <g fill="rgba(214,236,252,0.4)" stroke="rgba(190,214,236,0.95)" strokeWidth="1.6">
          <rect x="36" y="60" width="5.5" height="31" rx="2.5" />
          <rect x="58.5" y="60" width="5.5" height="31" rx="2.5" />
          <rect x="33" y="84" width="34" height="6" rx="3" />
        </g>
        <line x1="38" y1="87" x2="62" y2="87" stroke="#20242c" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    </span>
  );
}

/**
 * 時計型フレーム（自作CSS/SVG、公式画像不使用）。
 * 初代はユーザーの参考写真（玩具）に寄せ、白〜銀の丸い本体＋
 * 透明な丸カバー＋黒地4色アーク＋右の銀ボタン＋透明ヒンジ＋
 * 下部の透明メダルガイド＋黒模様の白ベルトにする
 * （.watch-tier-0 のCSS、画像そのものは不使用）。
 * 全223種コンプリート後は零式（黒＋青）の姿になる。
 * 中央の真円レンズの中にカメラ映像／写真が入る。
 * cover="open" でカバーが上に開いて光る（撮影・スキャン時）。
 */
function WatchLens({
  cover = "closed",
  tame = false,
  tier = 0,
  accent = "#e0233c",
  spin = false,
  children,
}: {
  cover?: "closed" | "open";
  tame?: boolean;
  tier?: number;
  accent?: string;
  spin?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="watch-lens-wrap relative mt-1">
      <div className="watch-belt watch-belt--top" aria-hidden="true" />
      <div className="watch-body">
        <span className="watch-side-btn watch-side-btn--cyan" aria-hidden="true" />
        <span className="watch-side-btn watch-side-btn--red" aria-hidden="true" />
        <WatchTicks tier={tier} accent={accent} spin={spin} />
        <div className="watch-hinge-bar" aria-hidden="true" />
        {tier < 1 && <span className="watch-hinge-right" aria-hidden="true" />}
        <div
          className={`watch-cover ${cover === "open" ? "watch-cover--open" : ""}`}
          aria-hidden="true"
        />
        <div
          className={`lens-oval relative mx-auto aspect-square w-full overflow-hidden bg-[#1e1b4b] ${
            tame ? "lens-oval--tame" : ""
          }`}
        >
          {children}
        </div>
        {tier < 1 && (
          <>
            {/* メダル挿入口風スリット＋左右の小さなボタン（初代のみ） */}
            <span className="watch-face-btn watch-face-btn--cyan" aria-hidden="true" />
            <span className="watch-medal-slot" aria-hidden="true" />
            <span className="watch-face-btn watch-face-btn--red" aria-hidden="true" />
          </>
        )}
      </div>
      <div className="watch-belt watch-belt--bottom" aria-hidden="true" />
    </div>
  );
}

/** 「今日のお題！○○族の妖怪を激写！」バナー */
function QuestBanner({ compact = false }: { compact?: boolean }) {
  const quest = questForDate(localDateString());
  return (
    <div
      className={`font-pop flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full border-[3px] border-[#14275c] bg-white text-[#4c1d95] shadow-[0_4px_0_#14275c] ${
        compact ? "px-3 py-1.5 text-[13px]" : "px-4 py-2 text-sm"
      }`}
      role="note"
      aria-label={`今日のお題、${quest.tribe}の妖怪を激写`}
    >
      <span className="rounded-full bg-[#7c3aed] px-2.5 py-0.5 text-xs text-white">今日のお題！</span>
      <span>
        <span style={{ color: quest.color }}>{quest.tribe}</span>の妖怪を激写！
      </span>
    </div>
  );
}

function Stars({ count }: { count: number }) {
  return (
    <span aria-label={`レア度 星${count}`} className="tracking-tight text-amber-500">
      {"★".repeat(count)}
      <span className="text-[var(--border)]">{"★".repeat(Math.max(0, 5 - count))}</span>
    </span>
  );
}

const iconProps = {
  width: 22,
  height: 22,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const IconCamera = () => (
  <svg {...iconProps}><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></svg>
);
const IconImage = () => (
  <svg {...iconProps}><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></svg>
);
const IconSparkle = () => (
  <svg {...iconProps}><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" /><circle cx="12" cy="12" r="3" /></svg>
);
const IconBook = () => (
  <svg {...iconProps}><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>
);
const IconSwitch = () => (
  <svg {...iconProps}><path d="M17 2.1 21 6l-4 3.9" /><path d="M3 12a9 9 0 0 1 15-6.7L21 8" /><path d="m7 21.9-4-3.9 4-3.9" /><path d="M21 12a9 9 0 0 1-15 6.7L3 16" /></svg>
);
const IconVolume = ({ muted }: { muted: boolean }) => (
  <svg {...iconProps}>
    <path d="M11 5 6 9H2v6h4l5 4V5z" />
    {muted ? <path d="m22 9-6 6M16 9l6 6" /> : <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />}
  </svg>
);
const IconDownload = () => (
  <svg {...iconProps}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5M12 15V3" /></svg>
);
const IconBack = () => (
  <svg {...iconProps}><path d="m15 18-6-6 6-6" /></svg>
);
const IconShare = () => (
  <svg {...iconProps}><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" /></svg>
);
const IconCopy = () => (
  <svg {...iconProps}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
);
const IconCheck = () => (
  <svg {...iconProps}><path d="M20 6 9 17l-5-5" /></svg>
);

/* ------------------------------------------------------------------ */
/* シェア（結果・図鑑）                                                */
/* Web Share API が使えれば画像＋文面を共有し、使えない環境では        */
/* X投稿用リンク（文面プリセット）と文面コピーを出す。                 */
/* ページのURLは埋め込まない（公開先が決まったら文面に足せる形）。     */
/* ------------------------------------------------------------------ */

function xPostUrl(text: string): string {
  const base = `https://x.com/intent/tweet?text=${encodeURIComponent(text)}`;
  return SITE_URL ? `${base}&url=${encodeURIComponent(SITE_URL)}` : base;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function ShareButtons({
  text,
  makeFile,
  primaryLabel,
  tone = "light",
}: {
  text: string;
  /** 結果画像をファイルとして共有したいときだけ渡す */
  makeFile?: () => Promise<File>;
  primaryLabel: string;
  tone?: "light" | "dark";
}) {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canWebShare = typeof navigator !== "undefined" && "share" in navigator;

  const share = async () => {
    if (busy) return;
    setNote(null);
    if (!canWebShare) {
      setNote("この環境では直接シェアできないので、下のX投稿か文面コピーを使ってね。");
      return;
    }
    setBusy(true);
    try {
      if (makeFile) {
        const file = await makeFile();
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], text, title: SITE_NAME });
          return;
        }
      }
      await navigator.share({
        text,
        title: SITE_NAME,
        ...(SITE_URL ? { url: SITE_URL } : {}),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setNote("シェアできなかったので、下のX投稿か文面コピーを使ってね。");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    const ok = await copyText(SITE_URL ? `${text}\n${SITE_URL}` : text);
    setNote(ok ? "文面をコピーしました！" : "コピーできませんでした。文面を長押しで選んでね。");
  };

  const subBtn =
    tone === "dark"
      ? "menu-btn menu-white px-3 py-3 text-sm"
      : "menu-btn menu-white px-3 py-3 text-sm";
  return (
    <div>
      <button
        type="button"
        onClick={() => void share()}
        disabled={busy}
        className="menu-btn menu-violet px-6 py-3.5 text-base"
      >
        <IconShare />
        {busy ? "準備中…" : primaryLabel}
      </button>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <a
          href={xPostUrl(text)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Xに投稿する"
          className={`${subBtn} no-underline`}
        >
          <span aria-hidden="true" className="text-base font-black">𝕏</span>
          Xに投稿
        </a>
        <button type="button" onClick={() => void copy()} className={subBtn}>
          <IconCopy />
          {SITE_URL ? "リンクをコピー" : "文面をコピー"}
        </button>
      </div>
      {note && (
        <p
          role="status"
          className={`font-pop mx-auto mt-2.5 flex w-fit max-w-full items-center justify-center gap-1.5 rounded-full px-3.5 py-1 text-center text-sm ${
            tone === "dark" ? "bg-[#14275c]/60 text-purple-100" : "bg-[#14275c]/70 text-white"
          }`}
        >
          <IconCheck />
          {note}
        </p>
      )}
    </div>
  );
}

/** あそびかた3ステップのカード（初回案内・ホーム共通） */
function HowSteps() {
  return (
    <ol className="space-y-3 text-left">
      {HOW_STEPS.map((step, i) => (
        <li key={step.title} className="flex gap-3">
          <span
            aria-hidden="true"
            className="font-pop flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-[3px] border-[#14275c] bg-[#ffc61a] text-base text-[#5c3d00] shadow-[0_3px_0_#14275c]"
          >
            {i + 1}
          </span>
          <span>
            <span className="font-pop block text-[15px] leading-snug text-[#14275c]">
              {step.title}
            </span>
            <span className="mt-0.5 block text-[13px] leading-relaxed text-[#33475c]">
              {step.body}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------------ */
/* 結果画像の生成（canvas で合成してダウンロード）                     */
/* ------------------------------------------------------------------ */

/**
 * サイト名ロゴプレート（保存画像用）：黄色い横長プレート＋ドット模様＋
 * 両端のネジ飾りの上に「ふしぎな」青＋「レンズ」オレンジの二重縁取り文字。
 * 画面の .site-logo-plate と同じ見た目を canvas で描き、プレート幅を返す。
 * (x, centerY) はプレート左端と縦中心。
 */
function drawSiteLogoPlate(
  ctx: CanvasRenderingContext2D,
  x: number,
  centerY: number,
  size: number,
): number {
  ctx.save();
  ctx.font = `900 ${size}px 'Hiragino Maru Gothic ProN', 'M PLUS Rounded 1c', 'Hiragino Sans', sans-serif`;
  const blueText = "ふしぎな";
  const orangeText = "レンズ";
  const blueW = ctx.measureText(blueText).width;
  const orangeW = ctx.measureText(orangeText).width;
  const padX = size * 1.05;
  const plateW = blueW + orangeW + padX * 2;
  const plateH = size * 1.62;
  const plateY = centerY - plateH / 2;
  const platePath = () => {
    ctx.beginPath();
    ctx.roundRect(x, plateY, plateW, plateH, plateH / 2);
  };
  // 立体感の影
  ctx.shadowColor = "rgba(42,10,94,0.55)";
  ctx.shadowOffsetY = size * 0.16;
  ctx.shadowBlur = 0;
  platePath();
  const plateGrad = ctx.createLinearGradient(0, plateY, 0, plateY + plateH);
  plateGrad.addColorStop(0, "#ffec6b");
  plateGrad.addColorStop(0.45, "#ffd21a");
  plateGrad.addColorStop(1, "#ffb800");
  ctx.fillStyle = plateGrad;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowOffsetY = 0;
  // ドット模様（プレート内にクリップ）
  ctx.save();
  platePath();
  ctx.clip();
  const dotGap = size * 0.52;
  for (let dy = plateY + dotGap * 0.5; dy < plateY + plateH; dy += dotGap) {
    for (let dx = x + dotGap * 0.5; dx < x + plateW; dx += dotGap) {
      ctx.beginPath();
      ctx.arc(dx, dy, size * 0.055, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.38)";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(dx + dotGap / 2, dy + dotGap / 2, size * 0.05, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(180,120,0,0.20)";
      ctx.fill();
    }
  }
  // 上部の光沢
  const gloss = ctx.createLinearGradient(0, plateY, 0, plateY + plateH * 0.55);
  gloss.addColorStop(0, "rgba(255,255,255,0.55)");
  gloss.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gloss;
  ctx.fillRect(x, plateY, plateW, plateH * 0.55);
  ctx.restore();
  // 縁
  platePath();
  ctx.lineWidth = Math.max(3, size * 0.09);
  ctx.strokeStyle = "#b97e00";
  ctx.stroke();
  // 両端のネジ飾り
  const screwR = size * 0.24;
  for (const screwX of [x + size * 0.52, x + plateW - size * 0.52]) {
    const screwGrad = ctx.createRadialGradient(
      screwX - screwR * 0.35,
      centerY - screwR * 0.35,
      screwR * 0.15,
      screwX,
      centerY,
      screwR,
    );
    screwGrad.addColorStop(0, "#fff8d6");
    screwGrad.addColorStop(0.5, "#ffd94d");
    screwGrad.addColorStop(1, "#d99a00");
    ctx.beginPath();
    ctx.arc(screwX, centerY, screwR, 0, Math.PI * 2);
    ctx.fillStyle = screwGrad;
    ctx.fill();
    ctx.lineWidth = Math.max(2, size * 0.055);
    ctx.strokeStyle = "rgba(146,104,0,0.85)";
    ctx.stroke();
    ctx.strokeStyle = "rgba(146,104,0,0.75)";
    ctx.lineWidth = Math.max(2, size * 0.07);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(screwX - screwR * 0.55, centerY);
    ctx.lineTo(screwX + screwR * 0.55, centerY);
    ctx.moveTo(screwX, centerY - screwR * 0.55);
    ctx.lineTo(screwX, centerY + screwR * 0.55);
    ctx.stroke();
  }
  // 文字：濃色の外フチ→白フチ→青／オレンジのグラデーション塗り
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;
  const textY = centerY + size * 0.04;
  const parts: Array<{ text: string; x: number; top: string; bottom: string }> = [
    { text: blueText, x: x + padX, top: "#4dd8ff", bottom: "#0077d9" },
    { text: orangeText, x: x + padX + blueW, top: "#ffb03a", bottom: "#f04e00" },
  ];
  for (const part of parts) {
    ctx.strokeStyle = "#14275c";
    ctx.lineWidth = size * 0.3;
    ctx.strokeText(part.text, part.x, textY);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = size * 0.17;
    ctx.strokeText(part.text, part.x, textY);
    const fill = ctx.createLinearGradient(0, textY - size * 0.5, 0, textY + size * 0.5);
    fill.addColorStop(0, part.top);
    fill.addColorStop(1, part.bottom);
    ctx.fillStyle = fill;
    ctx.fillText(part.text, part.x, textY);
  }
  ctx.restore();
  return plateW;
}

/**
 * サイト名ロゴ（保存画像用）：差し替え枠 SITE_LOGO_IMAGE_URL が設定
 * されていればその画像をプレートと同じ高さで描き、未設定・読み込み
 * 失敗のときは黄色プレート再現（drawSiteLogoPlate）にフォールバック
 * する。描いた幅を返す。
 */
async function drawSiteLogo(
  ctx: CanvasRenderingContext2D,
  x: number,
  centerY: number,
  size: number,
): Promise<number> {
  if (SITE_LOGO_IMAGE_URL) {
    try {
      const logo = await loadImage(SITE_LOGO_IMAGE_URL);
      const logoH = size * 1.62;
      const logoW = (logo.naturalWidth / logo.naturalHeight) * logoH;
      ctx.drawImage(logo, x, centerY - logoH / 2, logoW, logoH);
      return logoW;
    } catch {
      // 読み込み失敗時はプレート再現へ
    }
  }
  return drawSiteLogoPlate(ctx, x, centerY, size);
}

async function buildResultImage(
  photoDataUrl: string,
  yokai: Yokai,
  dateStr: string,
  medalState: "new" | "owned" | null = null,
  questClear = false,
  medalCount: number | null = null,
): Promise<Blob> {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");

  // 背景は種族カラー（イサマシ=赤、フシギ=黄色…）。特別枠は金・虹色、
  // エンマ大王は金＋黒
  const theme = themeFor(yokai);
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, theme.light);
  grad.addColorStop(0.42, theme.color);
  grad.addColorStop(1, theme.deep);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  if (isSpecialMedal(yokai) && yokai.id !== "enma") {
    const rainbow = ctx.createLinearGradient(0, 0, W, H);
    rainbow.addColorStop(0, "rgba(255,138,122,0.45)");
    rainbow.addColorStop(0.3, "rgba(255,213,74,0.45)");
    rainbow.addColorStop(0.55, "rgba(126,231,168,0.45)");
    rainbow.addColorStop(0.8, "rgba(103,232,249,0.45)");
    rainbow.addColorStop(1, "rgba(201,156,255,0.45)");
    ctx.fillStyle = rainbow;
    ctx.fillRect(0, 0, W, H);
  }
  // 写真（上部にカバー表示）
  const photo = await loadImage(photoDataUrl);
  // 一言コメントを消した分、写真を大きく見せる
  const photoH = 840;
  const scale = Math.max(W / photo.naturalWidth, photoH / photo.naturalHeight);
  const dw = photo.naturalWidth * scale;
  const dh = photo.naturalHeight * scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, photoH);
  ctx.clip();
  ctx.drawImage(photo, (W - dw) / 2, (photoH - dh) / 2, dw, dh);
  ctx.restore();

  // 出現した妖怪の姿（写真がはっきり見えるよう、顔を隠さない右下に小さく。
  // 放射光・発光などのエフェクトは写真に重ねない。差し替え画像は
  // 画面と同じ YOKAI_IMAGE_URLS 枠（未設定・失敗時はシルエット）
  const appearSize = 310;
  const appearX = W - appearSize / 2 - 36;
  const appearY = photoH - (questClear ? 330 : 300);
  let drewImage = false;
  const artUrl = yokaiImageUrl(yokai);
  if (artUrl) {
    try {
      const art = await loadImage(artUrl);
      const s = Math.min(appearSize / art.naturalWidth, appearSize / art.naturalHeight);
      ctx.save();
      ctx.shadowColor = "rgba(20,39,92,0.55)";
      ctx.shadowBlur = 36;
      ctx.shadowOffsetY = 18;
      ctx.drawImage(art, appearX - (art.naturalWidth * s) / 2, appearY - (art.naturalHeight * s) / 2, art.naturalWidth * s, art.naturalHeight * s);
      ctx.restore();
      drewImage = true;
    } catch {
      drewImage = false;
    }
  }
  if (!drewImage) {
    ctx.save();
    ctx.translate(appearX - appearSize / 2, appearY - appearSize / 2);
    ctx.scale(appearSize / 100, appearSize / 100);
    ctx.shadowColor = "rgba(20,39,92,0.55)";
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 2.4;
    ctx.fillStyle = yokai.id === "enma" ? "#171321" : theme.color;
    ctx.strokeStyle = yokai.id === "enma" ? "#ffd54a" : "#ffffff";
    ctx.lineWidth = 2.6;
    ctx.lineJoin = "round";
    const path = new Path2D(yokai.silhouette);
    ctx.fill(path);
    ctx.stroke(path);
    ctx.restore();
  }

  // 「○○を激写した！」スタンプ（写真の下部に斜めにドン。お題クリア時は併記）
  // 文字と種族カラーの間に白い帯を挟み、文字は種族の濃い色で読めるようにする
  ctx.save();
  ctx.translate(W / 2, photoH - (questClear ? 112 : 94));
  ctx.rotate(-0.09);
  const stampText = `${yokai.name}を激写した！`;
  let stampFont = 78;
  ctx.font = `900 ${stampFont}px 'Hiragino Maru Gothic ProN', 'Hiragino Sans', sans-serif`;
  while (ctx.measureText(stampText).width > W - 210 && stampFont > 40) {
    stampFont -= 4;
    ctx.font = `900 ${stampFont}px 'Hiragino Maru Gothic ProN', 'Hiragino Sans', sans-serif`;
  }
  const stampW = ctx.measureText(stampText).width + 120;
  const stampH = questClear ? 184 : 134;
  const stampPath = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };
  ctx.shadowColor = "rgba(20,39,92,0.5)";
  ctx.shadowOffsetY = 14;
  ctx.shadowBlur = 0;
  stampPath(-stampW / 2 - 7, -stampH / 2 - 7, stampW + 14, stampH + 14, 40);
  ctx.fillStyle = "#14275c";
  ctx.fill();
  ctx.shadowColor = "transparent";
  const stampGrad = ctx.createLinearGradient(0, -stampH / 2, 0, stampH / 2);
  stampGrad.addColorStop(0, theme.deep);
  stampGrad.addColorStop(1, theme.color);
  stampPath(-stampW / 2, -stampH / 2, stampW, stampH, 34);
  ctx.fillStyle = stampGrad;
  ctx.fill();
  ctx.lineWidth = 9;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  // 白い帯：種族カラーの内側に白を挟み、その上に濃い文字を置く
  const bandInset = 16;
  stampPath(
    -stampW / 2 + bandInset,
    -stampH / 2 + bandInset,
    stampW - bandInset * 2,
    stampH - bandInset * 2,
    24,
  );
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "rgba(20,39,92,0.14)";
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  const stampTextY = questClear ? -28 : 2;
  ctx.fillStyle = theme.deep;
  ctx.fillText(stampText, 0, stampTextY);
  if (questClear) {
    ctx.font = "800 42px 'Hiragino Maru Gothic ProN', 'Hiragino Sans', sans-serif";
    ctx.fillStyle = "#c2410c";
    ctx.fillText("🎯 お題クリア！", 0, 48);
  }
  ctx.restore();

  // テキスト：種族カラー（黄色・水色など明るい色でも）読めるよう、
  // 文字ブロックの下に濃紺の半透明パネルを敷く
  ctx.save();
  ctx.beginPath();
  const panelY = photoH + 32;
  const panelH = H - panelY - 24;
  ctx.roundRect(28, panelY, W - 56, panelH, 36);
  ctx.fillStyle = "rgba(18,24,54,0.55)";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(255,255,255,0.4)";
  ctx.stroke();
  ctx.restore();
  // 「○○が取り憑いてる！」は白い帯の上に濃い文字で、種族カラーの
  // 背景でもはっきり読めるようにする（画面の結果表示と同じ形）
  ctx.save();
  ctx.shadowColor = "rgba(20,39,92,0.5)";
  ctx.shadowOffsetY = 10;
  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.roundRect(52, photoH + 48, W - 104, 200, 36);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowOffsetY = 0;
  ctx.lineWidth = 7;
  ctx.strokeStyle = "#14275c";
  ctx.stroke();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  let titleFont = 86;
  ctx.font = `900 ${titleFont}px 'Hiragino Maru Gothic ProN', 'M PLUS Rounded 1c', 'Hiragino Sans', sans-serif`;
  while (
    Math.max(
      ctx.measureText(`${yokai.name}が`).width,
      ctx.measureText("取り憑いてる！").width,
    ) >
      W - 220 &&
    titleFont > 44
  ) {
    titleFont -= 4;
    ctx.font = `900 ${titleFont}px 'Hiragino Maru Gothic ProN', 'M PLUS Rounded 1c', 'Hiragino Sans', sans-serif`;
  }
  ctx.fillStyle = theme.deep;
  ctx.fillText(`${yokai.name}が`, W / 2, photoH + 98);
  ctx.fillStyle = "#14275c";
  ctx.fillText("取り憑いてる！", W / 2, photoH + 198);
  ctx.restore();
  ctx.save();
  ctx.shadowColor = "rgba(20,39,92,0.85)";
  ctx.shadowOffsetY = 4;
  ctx.shadowBlur = 0;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = theme.light;
  const tribeLine = `${yokai.tribe}　${"★".repeat(RARITY_STARS[yokai.rarity])} ${yokai.rarity}　好物：${yokai.favorite}`;
  let tribeFont = 42;
  ctx.font = `700 ${tribeFont}px 'Hiragino Sans', sans-serif`;
  while (ctx.measureText(tribeLine).width > W - 112 && tribeFont > 28) {
    tribeFont -= 2;
    ctx.font = `700 ${tribeFont}px 'Hiragino Sans', sans-serif`;
  }
  ctx.fillText(tribeLine, 56, photoH + 302);
  // 下部の行は重ならないよう下から積む：サイト名・日付・メダル数 → お題 → メダル
  const [yy = "", mm = "", dd = ""] = dateStr.split("-");
  const dateLabel = yy && mm && dd ? `${yy}/${Number(mm)}/${Number(dd)}` : dateStr;
  // サイト名は画面と同じロゴ枠で（未設定時は黄色プレート再現）
  const sitePlateW = await drawSiteLogo(ctx, 52, H - 62, 32);
  ctx.font = "800 31px 'Hiragino Maru Gothic ProN', 'Hiragino Sans', sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.fillText(
    medalCount !== null
      ? `　${dateLabel}　妖怪メダル ${medalCount} / ${YOKAI.length} 枚`
      : `　${dateLabel}`,
    52 + sitePlateW,
    H - 50,
  );
  let bottomY = H - 96;
  if (questClear) {
    ctx.font = "800 38px 'Hiragino Maru Gothic ProN', 'Hiragino Sans', sans-serif";
    ctx.fillStyle = "#ffffff";
    ctx.fillText("🎯 今日のお題クリア！", 56, bottomY);
    bottomY -= 52;
  }
  if (medalState) {
    ctx.font = "900 44px 'Hiragino Maru Gothic ProN', 'Hiragino Sans', sans-serif";
    ctx.fillStyle = theme.light;
    ctx.fillText(
      medalState === "new"
        ? `🏅 ${yokai.name}の妖怪メダルをゲット！`
        : `🏅 ${yokai.name}のメダルは持ってるよ`,
      56,
      bottomY,
    );
  }
  ctx.restore();

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("toBlob failed"))), "image/png");
  });
}

/* ------------------------------------------------------------------ */
/* 本体                                                                */
/* ------------------------------------------------------------------ */

interface RecordInfo {
  isNewSpecies: boolean;
  speciesCount: number;
  zeroCount: number;
  justUnlockedZeroWatch: boolean;
  justCompletedZero: boolean;
  justUnlockedEnma: boolean;
  justUnlockedLegends: string[];
  locksOpened: number[];
  questStreak: number;
}

export function App() {
  const queryClient = useQueryClient();
  const [screen, setScreen] = useState<Screen>("home");
  const [photo, setPhoto] = useState<string | null>(null);
  const [yokai, setYokai] = useState<Yokai | null>(null);
  const [recordInfo, setRecordInfo] = useState<RecordInfo | null>(null);
  const [recordFailed, setRecordFailed] = useState(false);
  const [facing, setFacing] = useState<Facing>("environment");
  const [cameraError, setCameraError] = useState<{ title: string; body: string } | null>(null);
  const [showWelcome, setShowWelcome] = useState<boolean>(() => {
    try {
      return localStorage.getItem(WELCOME_KEY) !== "1";
    } catch {
      return false;
    }
  });
  const [cameraReady, setCameraReady] = useState(false);
  /** 顔確認で弾いたときの案内（スキャン・記録には進まない） */
  const [faceNotice, setFaceNotice] = useState<
    "none" | "small" | "flat" | "still" | "error" | null
  >(null);
  const [checkingFace, setCheckingFace] = useState(false);
  /** シャッター後の動き確認中（「顔を少し動かしてね」案内） */
  const [livenessPrompt, setLivenessPrompt] = useState(false);
  const [muted, setMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem("husigi-lens-muted") === "1";
    } catch {
      return false;
    }
  });
  const [scanPhase, setScanPhase] = useState<ScanPhase>("scan");
  /** 妖怪出現の少し後に「○○を激写した！」スタンプを出す（その後にメダル演出） */
  const [gekishaShown, setGekishaShown] = useState(false);
  /**
   * 封印妖怪を新規ゲットした時だけ、メダルゲット演出の直後に鍵外れ
   * アニメーション（檻＋メダルが鍵穴へ＋鎖が1本外れる）を出す。
   * 被りでは recordInfo.locksOpened / justUnlockedLegends が空なので出ない。
   */
  const [sealRevealShown, setSealRevealShown] = useState(false);
  const sealRevealRef = useRef<HTMLDivElement | null>(null);
  const [pendingLegend, setPendingLegend] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showHow, setShowHow] = useState(false);
  /** 既に223枚集めている人が開いた時の零式ゲット演出（1回だけ） */
  const [showZeroGet, setShowZeroGet] = useState(false);
  const [zukanOpen, setZukanOpen] = useState(false);
  const [zukanPage, setZukanPage] = useState(0);
  const [pageDir, setPageDir] = useState<"next" | "prev">("next");
  const [zukanSearch, setZukanSearch] = useState("");
  const [discoveredFilter, setDiscoveredFilter] = useState<"all" | "found" | "missing">("all");
  const [selectedMedal, setSelectedMedal] = useState<Yokai | null>(null);
  /** 読み込み時に封印が解けたレジェンド（＋エンマ）のメダルゲット演出キュー */
  const [legendGetQueue, setLegendGetQueue] = useState<Yokai[]>([]);
  const legendGetSeenRef = useRef<Set<string>>(new Set());

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** カメラ起動の世代。ホームへ戻った後に届いた映像を付けないための印 */
  const cameraSeqRef = useRef(0);
  const cameraStartingRef = useRef(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const captureSeq = useRef(0);
  /** 顔確認の世代。途中でホームへ戻ったら結果を捨てるための印 */
  const faceCheckSeqRef = useRef(0);

  const collection = useQuery({
    queryKey: ["collection"],
    queryFn: () => getCollection({ date: localDateString() }),
  });
  const entriesById = useMemo(() => {
    const map = new Map<string, { count: number; firstSeen: string; lastSeen: string }>();
    for (const e of collection.data?.entries ?? []) map.set(e.yokaiId, e);
    return map;
  }, [collection.data]);
  const speciesCount =
    collection.data?.speciesCount ??
    [...entriesById.keys()].filter((id) => POOL_IDS.has(id)).length;
  const enmaJoined = collection.data?.enmaJoined ?? entriesById.has("enma");
  const remainingSpecies = Math.max(YOKAI.length - speciesCount, 0);
  const questStreak = collection.data?.questStreak ?? 0;
  const totalShots =
    collection.data?.totalShots ??
    [...entriesById.values()].reduce((sum, e) => sum + e.count, 0);
  const judgeCtxRef = useRef<JudgeContext>({
    counts: new Map<string, number>(),
    noNewStreak: 0,
    enmaJoined: false,
    watchTier: 0,
  });
  judgeCtxRef.current = {
    counts: new Map(
      [...entriesById.entries()]
        .filter(([id]) => POOL_IDS.has(id) || ZERO_IDS.has(id) || id === "enma")
        .map(([id, e]) => [id, e.count] as const),
    ),
    noNewStreak: collection.data?.noNewStreak ?? 0,
    enmaJoined,
    watchTier: watchTierOf(speciesCount),
  };
  /** ウォッチ進化段階（メダル枚数で決まる。既に超えている人は進化済み） */
  const watchTier = watchTierOf(speciesCount);
  const watchInfo = WATCH_TIERS[watchTier] as (typeof WATCH_TIERS)[number];
  /** 零式の追加妖怪の登録数（零式ゲット後だけ意味を持つ） */
  const zeroCount = [...entriesById.keys()].filter((id) => ZERO_IDS.has(id)).length;
  /** ウォッチの姿（初代=白、コンプリート後は零式）。色替えはなし */
  const lensPalette = watchPalette(watchTier);
  /* 旧版で保存されたレンズの色は消して、初代の白い見た目に戻す */
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_LENS_COLOR_KEY);
    } catch {
      // 保存に触れなくても表示は白のまま
    }
  }, []);

  const record = useMutation({
    mutationFn: (args: {
      yokaiId: string;
      date: string;
      questClear?: boolean;
    }) => recordSighting(args),
    onSuccess: (data) => {
      setRecordInfo({
        isNewSpecies: data.isNewSpecies,
        speciesCount: data.speciesCount,
        zeroCount: data.zeroCount,
        justUnlockedZeroWatch: data.justUnlockedZeroWatch,
        justCompletedZero: data.justCompletedZero,
        justUnlockedEnma: data.justUnlockedEnma,
        justUnlockedLegends: data.justUnlockedLegends,
        locksOpened: data.locksOpened,
        questStreak: data.questStreak,
      });
      if (data.justUnlockedEnma) playLegendFanfare(muted);
      setRecordFailed(false);
      void queryClient.invalidateQueries({ queryKey: ["collection"] });
    },
    onError: () => setRecordFailed(true),
  });

  const reset = useMutation({
    mutationFn: () => resetCollection(),
    onSuccess: () => {
      setConfirmReset(false);
      void queryClient.invalidateQueries({ queryKey: ["collection"] });
    },
    onError: () => {},
  });

  const openZukan = () => {
    setZukanOpen(false);
    setScreen("zukan");
  };

  const dismissWelcome = () => {
    setShowWelcome(false);
    try {
      localStorage.setItem(WELCOME_KEY, "1");
    } catch {
      // 保存できなくても今回の案内は閉じる
    }
  };

  /* 既に全223種集めている人：開いた時に零式ゲット演出を1回だけ出す */
  useEffect(() => {
    if (!collection.data || watchTier < 1 || screen !== "home" || showWelcome) return;
    try {
      if (localStorage.getItem(ZERO_SEEN_KEY) !== "1") setShowZeroGet(true);
    } catch {
      /* 保存できない環境では出さない */
    }
  }, [collection.data, watchTier, screen, showWelcome]);

  const dismissZeroGet = () => {
    setShowZeroGet(false);
    try {
      localStorage.setItem(ZERO_SEEN_KEY, "1");
    } catch {
      // 保存できなくても今回の演出は閉じる
    }
  };

  /* 読み込み時に封印が解けたレジェンド（＋エンマ）はメダルゲット演出を出す */
  useEffect(() => {
    const data = collection.data;
    if (!data) return;
    const fresh: Yokai[] = [];
    for (const id of data.justUnlockedLegends) {
      if (legendGetSeenRef.current.has(id)) continue;
      legendGetSeenRef.current.add(id);
      const y = YOKAI_BY_ID.get(id);
      if (y) fresh.push(y);
    }
    if (data.justUnlockedEnma && !legendGetSeenRef.current.has("enma")) {
      legendGetSeenRef.current.add("enma");
      fresh.push(ENMA);
    }
    if (fresh.length > 0) setLegendGetQueue((q) => [...q, ...fresh]);
  }, [collection.data]);

  /** レジェンドの封印進捗（開いた鍵の数）。封印妖怪自体は画面に出さない */
  const sealOpenedCount = (legendId: string): number =>
    (LEGEND_SEALS[legendId] ?? []).filter((id) => entriesById.has(id)).length;

  /**
   * 封印妖怪の新規ゲット直後の鍵外れ演出：メダルゲット演出
   * （gekishaShown＋新規登録）を見せてから少し置いて檻を出し、
   * その場でアニメーションが始まるよう画面内へスクロールする。
   * 被り（isNewSpecies でない）や封印と関係ない妖怪では出さない。
   */
  const hasSealReveal =
    recordInfo?.isNewSpecies === true &&
    (recordInfo.locksOpened.some((opened) => opened < 8) ||
      recordInfo.justUnlockedLegends.length > 0);
  useEffect(() => {
    if (screen !== "result" || !gekishaShown || !hasSealReveal || sealRevealShown) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t = setTimeout(() => setSealRevealShown(true), reduced ? 450 : 1750);
    return () => clearTimeout(t);
  }, [screen, gekishaShown, hasSealReveal, sealRevealShown]);
  useEffect(() => {
    if (!sealRevealShown) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    sealRevealRef.current?.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "center",
    });
  }, [sealRevealShown]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    try {
      localStorage.setItem("husigi-lens-muted", next ? "1" : "0");
    } catch {
      // 保存できなくても切り替え自体は効く
    }
    // BGMと効果音をまとめてオン／オフ（オンはこのタップを起点に再生開始）
    if (next) stopBgm();
    else startBgm();
  };

  /* BGM：最初のタップ／キー操作で開始（自動再生制限対策）。
     以後の操作でも AudioContext の再開を兼ねて呼ぶ（冪等）。 */
  useEffect(() => {
    if (muted) return;
    const start = () => startBgm();
    window.addEventListener("pointerdown", start);
    window.addEventListener("keydown", start);
    return () => {
      window.removeEventListener("pointerdown", start);
      window.removeEventListener("keydown", start);
    };
  }, [muted]);

  /* 画面が変わったら先頭へ（戻るボタンなどが常に見えるように） */
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);

  /* スキャン中はBGMを小さく。出現直後も少し待ってから戻して出現音を目立たせる */
  useEffect(() => {
    if (screen === "scanning") {
      setBgmDucked(true);
      return;
    }
    if (screen === "result") {
      const timer = setTimeout(() => setBgmDucked(false), 1700);
      return () => clearTimeout(timer);
    }
    setBgmDucked(false);
  }, [screen]);

  /* タブが隠れたらBGMを止め、戻ったら再開 */
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) pauseBgm();
      else resumeBgmIfWanted(muted);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [muted]);

  const stopCamera = useCallback(() => {
    // 起動待ちの映像が後から届いても付けないよう世代を進める
    cameraSeqRef.current += 1;
    cameraStartingRef.current = false;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraReady(false);
  }, []);

  /** 撮影画面からホームへ（カメラを止めて戻る） */
  const backHomeFromCamera = () => {
    // 顔確認・動き確認の途中でも戻れる。結果は捨てる
    faceCheckSeqRef.current += 1;
    setCheckingFace(false);
    setLivenessPrompt(false);
    stopCamera();
    setCameraError(null);
    setScreen("home");
  };

  /** レンズ起動時はまず「カメラで撮る／写真を選ぶ」の二択を出す */
  const openLens = () => {
    setCameraError(null);
    setScreen("choose");
  };

  /** 二択で「カメラで撮る」を選んだら撮影画面へ（カメラは自動で起動する） */
  const openCamera = () => {
    setCameraError(null);
    setScreen("camera");
  };

  const startCamera = useCallback(async (nextFacing: Facing) => {
    const seq = ++cameraSeqRef.current;
    cameraStartingRef.current = true;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraReady(false);
    setCameraError(null);
    setScreen("camera");
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError({
          title: "この環境ではカメラが使えません",
          body: "お使いのブラウザではカメラを起動できませんでした。下の「写真を選ぶ」なら、そのまま遊べるよ。",
        });
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing, width: { ideal: 1080 }, height: { ideal: 1440 } },
        audio: false,
      });
      // 待っている間にホームへ戻っていたら、映像は付けずに止める
      if (seq !== cameraSeqRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => undefined);
      }
      setCameraReady(true);
    } catch (err) {
      if (seq !== cameraSeqRef.current) return;
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        setCameraError({
          title: "カメラの許可が必要です",
          body: "ブラウザの設定でこのサイトのカメラを「許可」にしてから、もう一度試してね。iPhoneは「設定」→「Safari」→「カメラ」、Androidはブラウザのアドレスバー横の鍵アイコン→「権限」から変更できるよ。許可しなくても「写真を選ぶ」で遊べます。",
        });
      } else if (name === "NotFoundError" || name === "OverconstrainedError") {
        setCameraError({
          title: "使えるカメラが見つかりません",
          body: "この端末で使えるカメラが見つかりませんでした。「写真を選ぶ」で遊んでね。",
        });
      } else if (name === "NotReadableError") {
        setCameraError({
          title: "カメラが他のアプリで使用中かも",
          body: "他のアプリでカメラを使っていると起動できません。そのアプリを閉じてからもう一度試すか、「写真を選ぶ」で遊んでね。",
        });
      } else {
        setCameraError({
          title: "カメラを起動できませんでした",
          body: "もう一度試すか、「写真を選ぶ」で遊んでね。写真は端末内だけで処理されます。",
        });
      }
    } finally {
      if (seq === cameraSeqRef.current) cameraStartingRef.current = false;
    }
  }, []);

  /* レンズ画面に入ったらカメラを自動でつける（起動ボタンを押す手間なし）。
     許可ダイアログはブラウザが出す。エラー時は案内を出し、自動では再試行しない */
  useEffect(() => {
    if (screen !== "camera") return;
    // シャッター後の待ち時間を短くするため顔検出モデルを先読み
    preloadFaceModel();
    if (streamRef.current || cameraStartingRef.current || cameraError) return;
    void startCamera(facing);
  }, [screen, cameraError, facing, startCamera]);

  /* 映像が先に届いて video 要素が後から付いた場合も、レンズに映す */
  const attachVideo = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el && streamRef.current && el.srcObject !== streamRef.current) {
      el.srcObject = streamRef.current;
      void el.play().catch(() => undefined);
    }
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  /** 写真が決まったらスキャン演出（探す→タメ→爆発）→ 判定 → 結果 */
  const beginScan = useCallback(
    (photoDataUrl: string, faceBox?: FaceBox) => {
      stopCamera();
      const seq = ++captureSeq.current;
      setPhoto(photoDataUrl);
      setYokai(null);
      setRecordInfo(null);
      setRecordFailed(false);
      setSaveNote(null);
      setGekishaShown(false);
      setSealRevealShown(false);
      setScanPhase("scan");
      setPendingLegend(false);
      setScreen("scanning");
      playScan(muted);
      const dateStr = localDateString();
      // 音のタイムラインと同期：タメで光が収束し、爆発と同時に結果へ
      const tameTimer = setTimeout(() => {
        if (captureSeq.current === seq) setScanPhase("tame");
      }, TAME_AT_MS);
      void (async () => {
        const judgedPromise = judgeYokai(photoDataUrl, judgeCtxRef.current, faceBox).catch(
          () => YOKAI[0] as Yokai,
        );
        void judgedPromise.then((judged) => {
          if (captureSeq.current === seq) {
            setPendingLegend(judged.rarity === "レジェンド");
          }
        });
        const [judged] = await Promise.all([
          judgedPromise,
          new Promise((r) => setTimeout(r, SCAN_MS)),
        ]);
        clearTimeout(tameTimer);
        if (captureSeq.current !== seq) return;
        setScanPhase("burst");
        setYokai(judged);
        setScreen("result");
        if (judged.rarity === "レジェンド") {
          playLegendFanfare(muted);
        } else {
          playAppear(muted);
        }
        // 出現を見せて少し間を置いてから「○○を激写した！」スタンプをドン
        setTimeout(() => {
          if (captureSeq.current !== seq) return;
          setGekishaShown(true);
          playGekishaStamp(muted);
        }, 780);
        record.mutate({
          yokaiId: judged.id,
          date: dateStr,
          questClear: judged.tribe === questForDate(dateStr).tribe,
        });
      })();
    },
    // record.mutate は安定している前提で依存から外す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [muted, stopCamera],
  );

  /**
   * 本物の人の顔が映っているか、端末内の顔検出モデルで確かめてから
   * スキャンへ。映っていなければ妖怪は出さず案内を出す（撮影回数・
   * 図鑑には記録しない）。確認自体に失敗したときも緩い判定で通さず、
   * 「顔の確認ができませんでした」と案内して撮影に戻す。
   * カメラ撮影のときはカメラをつけたままなので、そのまま撮り直せる。
   */
  const checkFaceThenScan = async (
    photoDataUrl: string,
    opts?: {
      /** 判定に使う画像（写真全体。画面の縁・ベゼルまで見るため） */
      analysis?: HTMLImageElement | HTMLCanvasElement;
      /** 判定画像の顔枠を結果写真の座標へ直す */
      boxTransform?: (box: FaceBox) => FaceBox;
      /** カメラ撮影ならシャッター後の動き確認（ライブネス）も行う */
      live?: boolean;
    },
  ) => {
    if (checkingFace) return;
    const seq = ++faceCheckSeqRef.current;
    setCheckingFace(true);
    try {
      const img = opts?.analysis ?? (await loadImage(photoDataUrl));
      const result = await detectFace(img);
      if (seq !== faceCheckSeqRef.current) return;
      if (result.status !== "found") {
        setFaceNotice(result.status);
        return;
      }
      if (opts?.live) {
        // 画面・印刷物の顔を弾くため、カメラをつけたまま複数フレームで
        // 顔の動きを確認する。確認できなければ妖怪は出さない
        const video = videoRef.current;
        if (!video || !streamRef.current) {
          setFaceNotice("still");
          return;
        }
        setLivenessPrompt(true);
        const live = await checkLiveness(
          video,
          () => seq !== faceCheckSeqRef.current,
        );
        if (seq !== faceCheckSeqRef.current || live.status === "cancelled") {
          return;
        }
        if (live.status !== "alive") {
          setFaceNotice("still");
          return;
        }
      }
      setFaceNotice(null);
      beginScan(
        photoDataUrl,
        opts?.boxTransform ? opts.boxTransform(result.box) : result.box,
      );
    } catch {
      if (seq === faceCheckSeqRef.current) setFaceNotice("error");
    } finally {
      if (seq === faceCheckSeqRef.current) {
        setCheckingFace(false);
        setLivenessPrompt(false);
      }
    }
  };

  /** 写真選択を開く（顔検出モデルも先読みしておく） */
  const openFilePicker = () => {
    preloadFaceModel();
    fileRef.current?.click();
  };

  const shoot = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || checkingFace) return;
    playShutter(muted);
    const targetW = 720;
    const targetH = 960;
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.max(targetW / vw, targetH / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    if (facing === "user") {
      ctx.translate(targetW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, (targetW - dw) / 2, (targetH - dh) / 2, dw, dh);
    // 判定は切り取る前のフレーム全体で行う（画面の縁・ベゼルまで見るため）。
    // 顔枠は結果写真の座標へ直して判定に渡す
    const analysis = document.createElement("canvas");
    const aScale = Math.min(1, 1280 / vw);
    analysis.width = Math.round(vw * aScale);
    analysis.height = Math.round(vh * aScale);
    analysis.getContext("2d")?.drawImage(video, 0, 0, analysis.width, analysis.height);
    const mirror = facing === "user";
    const boxTransform = (box: FaceBox): FaceBox => {
      const x = (box.x * dw + (targetW - dw) / 2) / targetW;
      const width = (box.width * dw) / targetW;
      return {
        x: mirror ? 1 - x - width : x,
        y: (box.y * dh + (targetH - dh) / 2) / targetH,
        width,
        height: (box.height * dh) / targetH,
      };
    };
    void checkFaceThenScan(canvas.toDataURL("image/jpeg", 0.9), {
      analysis,
      boxTransform,
      live: true,
    });
  };

  const onPickFile = (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    void (async () => {
      try {
        const img = await loadImage(url);
        const targetW = 720;
        const targetH = 960;
        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const scale = Math.max(targetW / img.naturalWidth, targetH / img.naturalHeight);
        const dw = img.naturalWidth * scale;
        const dh = img.naturalHeight * scale;
        ctx.drawImage(img, (targetW - dw) / 2, (targetH - dh) / 2, dw, dh);
        // 判定は元の写真全体で行う（画面の縁・ベゼル・紙の縁まで見るため）
        const boxTransform = (box: FaceBox): FaceBox => ({
          x: (box.x * dw + (targetW - dw) / 2) / targetW,
          y: (box.y * dh + (targetH - dh) / 2) / targetH,
          width: (box.width * dw) / targetW,
          height: (box.height * dh) / targetH,
        });
        void checkFaceThenScan(canvas.toDataURL("image/jpeg", 0.9), {
          analysis: img,
          boxTransform,
        });
      } catch {
        setCameraError({
          title: "その画像は読み込めませんでした",
          body: "別の写真を選んでみてね。",
        });
        setScreen("camera");
      } finally {
        URL.revokeObjectURL(url);
      }
    })();
  };

  const saveResult = async () => {
    if (!photo || !yokai || saving) return;
    setSaving(true);
    setSaveNote(null);
    try {
      const quest = questForDate(localDateString());
      const blob = await buildResultImage(
        photo,
        yokai,
        localDateString(),
        recordInfo ? (recordInfo.isNewSpecies ? "new" : "owned") : null,
        yokai.tribe === quest.tribe,
        recordInfo?.speciesCount ?? speciesCount,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `husigi-lens-${yokai.id}-${localDateString()}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setSaveNote("結果画像を保存しました！");
    } catch {
      setSaveNote("保存に失敗しました。もう一度試してください。");
    } finally {
      setSaving(false);
    }
  };

  const badgeUnlocked =
    recordInfo?.isNewSpecies === true && yokai !== null && POOL_IDS.has(yokai.id)
      ? BADGES.find((b) => b.species === recordInfo.speciesCount)
      : undefined;
  const isLegendResult =
    yokai?.rarity === "レジェンド" ||
    recordInfo?.justUnlockedEnma === true ||
    (recordInfo?.justUnlockedLegends.length ?? 0) > 0;
  const heroYokai = [YOKAI_BY_ID.get("jibanyan"), YOKAI_BY_ID.get("komasan"), YOKAI_BY_ID.get("komajiro")] as Yokai[];

  const quest = questForDate(localDateString());
  const questClear = yokai !== null && yokai.tribe === quest.tribe;
  const resultTheme = yokai ? themeFor(yokai) : UNDISCOVERED_THEME;
  const medalCount = recordInfo?.speciesCount ?? speciesCount;
  const resultShareText = yokai
    ? `${SITE_NAME}で${yokai.name}を激写した！${yokai.name}が取り憑いてた！${questClear ? "🎯お題クリア！" : ""}妖怪メダル${medalCount}/${YOKAI.length}枚 #${SITE_NAME}`
    : "";
  const zukanShareText = `${SITE_NAME}で妖怪メダルを${speciesCount}/${YOKAI.length}枚集めたよ！顔を撮ると取り憑いてる妖怪が出てくるよ #${SITE_NAME}`;
  const makeResultFile = async (): Promise<File> => {
    if (!photo || !yokai) throw new Error("no result");
    const blob = await buildResultImage(
      photo,
      yokai,
      localDateString(),
      recordInfo ? (recordInfo.isNewSpecies ? "new" : "owned") : null,
      yokai.tribe === quest.tribe,
      medalCount,
    );
    return new File([blob], `husigi-lens-${yokai.id}-${localDateString()}.png`, {
      type: "image/png",
    });
  };

  const selectedEntry = selectedMedal ? entriesById.get(selectedMedal.id) : undefined;
  const selectedDiscovered = selectedEntry !== undefined;
  const selectedEnmaSecret = selectedMedal?.id === "enma" && !selectedDiscovered;
  const selectedSecret =
    selectedEnmaSecret || (selectedMedal?.id === "tsuchinokopanda" && !selectedDiscovered);
  const selectedTheme = selectedMedal ? themeFor(selectedMedal, selectedDiscovered) : UNDISCOVERED_THEME;

  /* 妖怪大辞典：種族ごとのページ＋最後にその他ページ（レジェンド・宝石ニャン・エンマ） */
  const ZUKAN_TRIBES = [
    "イサマシ族", "フシギ族", "ゴーケツ族", "プリチー族",
    "ポカポカ族", "ウスラカゲ族", "ブキミー族", "ニョロロン族",
  ];
  const zukanPages = [
    ...ZUKAN_TRIBES.map((tribe) => ({
      key: tribe,
      label: tribe,
      theme: TRIBE_THEMES[tribe] ?? UNDISCOVERED_THEME,
      members: YOKAI.filter((y) => y.tribe === tribe && (y.no === null || y.no < 214)),
      special: false,
      zero: false,
    })),
    {
      key: "special",
      label: "その他ページ",
      theme: enmaJoined ? ENMA_THEME : SPECIAL_THEME,
      members: YOKAI.filter((y) => y.no !== null && y.no >= 214),
      special: true,
      zero: false,
    },
    // 零式をゲットするまでは追加妖怪の枠自体を出さない
    ...(watchTier >= 1
      ? [
          {
            key: "zero",
            label: "零式の妖怪",
            theme: { color: "#38d6f5", deep: "#0e4d8f", light: "#d9f4ff", ink: "#ffffff" },
            members: ZERO_YOKAI,
            special: true,
            zero: true,
          },
        ]
      : []),
  ];
  const currentPage = zukanPages[Math.min(zukanPage, zukanPages.length - 1)] as (typeof zukanPages)[number];
  const goPage = (idx: number) => {
    const next = Math.max(0, Math.min(idx, zukanPages.length - 1));
    setPageDir(next >= zukanPage ? "next" : "prev");
    setZukanPage(next);
  };
  const searching = zukanSearch.trim() !== "" || discoveredFilter !== "all";
  // シークレット枠・零式の追加妖怪は解放されるまで検索にも出さない
  // （旧版で登録済みの思い出枠だけは記録として検索できる）
  const searchPool = [
    ...YOKAI,
    ...(watchTier >= 1
      ? ZERO_YOKAI
      : LEGACY_YOKAI.filter((y) => entriesById.has(y.id))),
    ...(enmaJoined ? [ENMA] : []),
  ];
  const searchResults = searchPool.filter(
    (y) =>
      (zukanSearch.trim() === "" || y.name.includes(zukanSearch.trim())) &&
      (discoveredFilter === "all" || (discoveredFilter === "found") === entriesById.has(y.id)),
  );
  const renderMedalCell = (y: Yokai, dark = false) => {
    const entry = entriesById.get(y.id);
    const discovered = entry !== undefined;
    const isSecret = y.id === "tsuchinokopanda" && !discovered;
    return (
      <button
        key={y.id}
        type="button"
        onClick={() => setSelectedMedal(y)}
        aria-label={
          discovered
            ? `${y.name}のメダルの詳細を見る`
            : y.no !== null
              ? `No.${String(y.no).padStart(3, "0")} 未登録メダルの詳細を見る`
              : "未登録メダルの詳細を見る"
        }
        className="medal-cell relative flex flex-col items-center px-0.5 pt-1 text-center transition-transform active:scale-95"
      >
        {isSecret && (
          <span className="font-pop absolute -top-1.5 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full border-2 border-[#14275c] bg-amber-400 px-2 py-0.5 text-[10px] text-purple-950 shadow">
            シークレット
          </span>
        )}
        <span className="book-slot block w-full max-w-[6.5rem]">
          <YokaiMedal yokai={y} discovered={discovered} className="w-full" />
        </span>
        <span
          className={`mt-1 text-[10px] font-bold ${
            dark ? "text-amber-100" : "text-[#33475c]"
          }`}
        >
          {y.no !== null ? `No.${String(y.no).padStart(3, "0")}` : "特別枠"}
          {y.isLegend ? " レジェンド" : ""}
          {discovered ? ` ・ ${entry.count}回` : ""}
        </span>
      </button>
    );
  };

  useEffect(() => {
    if (!selectedMedal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedMedal(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedMedal]);

  useEffect(() => {
    if (!showWelcome) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismissWelcome();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // dismissWelcome は安定した処理のみ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showWelcome]);

  return (
    <div
      className={`game-bg min-h-screen text-[var(--text)] watch-tier-${watchTier}`}
      style={
        {
          "--lens-light": lensPalette.light,
          "--lens-main": lensPalette.main,
          "--lens-deep": lensPalette.deep,
          "--lens-accent": lensPalette.accent,
        } as CSSProperties
      }
    >
      <SafeAreaTopScrim
        backgroundColor="#8b5cf6"
      />
      {(screen === "choose" || screen === "camera" || screen === "scanning") && (
        <div
          className={`honke-bg fixed inset-0 ${screen === "scanning" ? "honke-bg--scan" : ""}`}
          aria-hidden="true"
        />
      )}
      {screen === "scanning" && <FullScreenAura phase={scanPhase} legend={pendingLegend} />}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label="写真を選ぶ"
        onChange={(e) => {
          onPickFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      <main className="relative z-10 mx-auto w-full max-w-md px-4 pb-safe">
        {/* ---------------- ホーム ---------------- */}
        {screen === "home" && (
          <div className="anim-screen-enter flex flex-col items-center pt-3 pb-10">
            {/* 上画面：ロゴ＋レンズ */}
            <section className="upper-screen w-full" aria-label="タイトル">
              <div className="upper-inner px-4 pt-4 pb-3">
                <div className="flex items-start justify-between">
                  <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-[#ffc61a] px-2.5 py-0.5 text-[11px] text-[#5c3d00] shadow-[0_3px_0_#14275c]">
                    スマホで遊べる！
                  </span>
                  <button
                    type="button"
                    aria-label={muted ? "BGMと効果音を出す" : "BGMと効果音を消す"}
                    onClick={toggleMute}
                    className="icon-btn h-11 w-11"
                  >
                    <IconVolume muted={muted} />
                  </button>
                </div>
                <h1 className="mt-3 text-center">
                  <SiteLogoPlate className="text-[clamp(24px,8.4vw,34px)]" />
                </h1>
                <p className="subtitle-outline mt-3.5 text-center text-[clamp(12px,3.5vw,15px)] whitespace-nowrap">
                  ★ 友達に取り憑いてる妖怪、見てみよう！ ★
                </p>
                <div className={`watch-home-size relative mx-auto ${watchTier < 1 ? "mt-12 mb-12" : "mt-9 mb-9"}`}>
                  {watchTier < 1 && <span className="watch-home-rays" aria-hidden="true" />}
                  <div className="watch-belt-mini watch-belt-mini--top -top-8 rounded-t-2xl" aria-hidden="true" />
                  <div className="watch-belt-mini watch-belt-mini--bottom -bottom-8 rounded-b-2xl" aria-hidden="true" />
                  <div className="watch-dial" aria-hidden="true" />
                  {watchTier < 1 && (
                    <>
                      {/* 初代：4色渦巻き文字盤＋銀ボタン＋透明ヒンジ＋メダルガイド */}
                      <WatchFaceSwirl />
                      <span className="watch-home-hinge" aria-hidden="true" />
                      <span className="watch-home-hinge watch-home-hinge--right" aria-hidden="true" />
                      <span className="watch-home-tab watch-home-tab--cyan" aria-hidden="true" />
                      <span className="watch-home-tab watch-home-tab--red" aria-hidden="true" />
                      <span className="watch-home-slot" aria-hidden="true" />
                    </>
                  )}
                  {watchTier >= 1 && (
                    <span className="font-pop absolute bottom-4 left-1/2 z-[2] -translate-x-1/2 rounded-full border-2 border-[#14275c] bg-[#232733] px-2.5 py-0.5 text-[11px] text-cyan-200 shadow-[0_2px_0_#14275c]" aria-hidden="true">
                      零式
                    </span>
                  )}
                  <div
                    className="anim-purple-glow pointer-events-none absolute -inset-5 rounded-full"
                    style={{
                      background:
                        watchTier < 1
                          ? "radial-gradient(circle, rgba(255,220,40,0.5) 0%, rgba(255,220,40,0.2) 48%, rgba(255,220,40,0) 72%)"
                          : "radial-gradient(circle, rgba(168,85,247,0.45) 0%, rgba(168,85,247,0.18) 45%, rgba(168,85,247,0) 72%)",
                    }}
                    aria-hidden="true"
                  />
                  <LensRings className="absolute inset-0 h-full w-full" />
                  {watchTier < 1 && (
                    /* 初代：透明な丸いレンズカバー（光沢のみ、文字盤は透ける） */
                    <span className="watch-home-cover" aria-hidden="true" />
                  )}
                  <div className="absolute inset-0 z-[3] flex items-center justify-center">
                    <div className="anim-float">
                      <YokaiMedal yokai={heroYokai[0] as Yokai} className={watchTier < 1 ? "h-[4.75rem] w-[4.75rem]" : "h-24 w-24"} />
                    </div>
                  </div>
                  <YokaiMedal yokai={heroYokai[1] as Yokai} badges={false} className={`absolute -left-2 bottom-1 z-[3] ${watchTier < 1 ? "h-12 w-12" : "h-14 w-14"}`} />
                  <YokaiMedal yokai={heroYokai[2] as Yokai} badges={false} className={`absolute -right-2 top-3 z-[3] ${watchTier < 1 ? "h-12 w-12" : "h-14 w-14"}`} />
                  <span className="absolute left-1 top-2 text-xl text-[#ffc61a] [text-shadow:0_2px_0_#14275c]" aria-hidden="true">★</span>
                  <span className="absolute bottom-3 right-2 text-lg text-[#ff5f8f] [text-shadow:0_2px_0_#14275c]" aria-hidden="true">★</span>
                  <span className="anim-twinkle absolute -left-3 top-10 text-base text-white [text-shadow:0_0_10px_rgba(255,213,74,1)]" aria-hidden="true">✦</span>
                  <span className="anim-twinkle absolute -right-3 bottom-12 text-base text-[#ffd54a] [text-shadow:0_0_10px_rgba(255,213,74,1)]" style={{ animationDelay: "0.6s" }} aria-hidden="true">✦</span>
                </div>
                <div className="flex justify-center pb-1">
                  <QuestBanner compact />
                </div>
              </div>
            </section>

            <Hinge />

            {/* 下画面：紫の操作パネル＋タイトルメニュー */}
            <section className="lower-panel w-full px-4 pt-4 pb-5" aria-label="メニュー">
              <div className="speech px-4 py-3">
                <p className="font-pop text-center text-[15px] leading-relaxed">
                  顔を撮ると取り憑いている妖怪が写って
                  <br />
                  妖怪メダルがもらえるよ！
                </p>
              </div>
              <div className="honke-panel mt-6 px-3.5 py-3">
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-gradient-to-r from-amber-300 to-yellow-400 px-3.5 py-1 text-sm text-[#5c3d00] shadow-[0_3px_0_#14275c]">
                  🏅 メダル {speciesCount} / {YOKAI.length} 枚
                </span>
                <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-white px-3.5 py-1 text-sm text-[#14275c] shadow-[0_3px_0_#14275c]">
                  📸 撮影 {totalShots}回
                </span>
                {questStreak > 0 && (
                  <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-[#ff4d5e] px-3.5 py-1 text-sm text-white shadow-[0_3px_0_#14275c]">
                    🔥 お題{questStreak}日連続クリア中！
                  </span>
                )}
              </div>
              {watchTier >= 1 && (
                <p className="font-pop mt-2.5 text-center text-sm text-[#14275c]">
                  ⌚ {watchInfo.name}
                  <span className="block text-xs font-bold text-[#5f74a3]">
                    零式の妖怪メダル {zeroCount} / {ZERO_YOKAI.length} 枚
                    {zeroCount >= ZERO_YOKAI.length
                      ? "・全部集めたよ！"
                      : `・あと${ZERO_YOKAI.length - zeroCount}枚でコンプリート！`}
                  </span>
                </p>
              )}
              </div>
              <button
                type="button"
                onClick={openLens}
                className="menu-btn menu-red mt-4 px-6 py-4 text-[22px]"
              >
                <IconCamera />
                レンズを起動
              </button>
              <button
                type="button"
                onClick={openZukan}
                className="menu-btn menu-yellow mt-3.5 px-4 py-3.5 text-lg"
              >
                <IconBook />
                <span className="whitespace-nowrap">妖怪メダル図鑑</span>
                <span className="whitespace-nowrap rounded-full border-2 border-[#14275c] bg-white px-2.5 py-0.5 text-xs text-[#14275c]">
                  メダル {speciesCount} / {YOKAI.length} 枚
                </span>
              </button>
              <p className="font-pop note-outline mt-2.5 text-center text-sm">
                {collection.isPending
                  ? "妖怪メダルを集めよう！"
                  : watchTier >= 1
                    ? zeroCount >= ZERO_YOKAI.length
                      ? "🎉 零式の妖怪も全部集めた！"
                      : `⌚ 零式の妖怪、あと${ZERO_YOKAI.length - zeroCount}種でコンプリート！`
                    : remainingSpecies > 0
                      ? `あと${remainingSpecies}種でコンプリート！`
                      : "全223種コンプリート！"}
              </p>
              <button
                type="button"
                aria-expanded={showHow}
                onClick={() => setShowHow((v) => !v)}
                className="menu-btn menu-cyan mt-3.5 px-6 py-3.5 text-xl"
              >
                <IconSparkle />
                あそびかた
              </button>
              {showHow && (
                <div className="speech speech--up anim-purun mt-5 px-4 py-4">
                  <HowSteps />
                  <p className="mt-3 text-xs leading-relaxed text-[#5f74a3]">
{watchTier >= 1
                      ? "零式では新しい妖怪も見えるようになったよ！"
                      : "出てくるのは初代の全223体！"}{" "}
                    同じ人には同じ妖怪が取り憑いてるから、
                    撮り直しても基本は同じ妖怪が出るよ（たまに違う妖怪が出ることも）。
                    ごく稀にツチノコパンダも…！？
                    今日のお題の種族を激写できたらクリアだよ。
                    お題を毎日クリアすると連続記録が伸びていくよ。
                    音ボタンでBGMと効果音をまとめてオン／オフできるよ。
                  </p>
                </div>
              )}
              <button
                type="button"
                onClick={openFilePicker}
                className="menu-btn menu-white mt-4 px-3 py-3 text-base"
              >
                <IconImage />
                写真を選ぶ
              </button>
              <p className="note-outline mt-4 text-center text-xs leading-relaxed">
                写真はこの端末の中だけで処理され、どこにも送られません。
              </p>
            </section>
          </div>
        )}


        {/* ---------------- 二択：カメラで撮る／写真を選ぶ ---------------- */}
        {screen === "choose" && (
          <div className="anim-screen-enter pt-4 pb-10 text-white">
            <div className="mb-3 flex items-center justify-between gap-2">
              <button
                type="button"
                aria-label="ホームに戻る"
                onClick={() => setScreen("home")}
                className="icon-btn font-pop h-11 shrink-0 gap-1 px-4 text-base whitespace-nowrap text-[#14275c]"
              >
                <span aria-hidden="true">←</span>
                戻る
              </button>
              <p className="font-pop note-outline text-lg whitespace-nowrap">どうやって探す？</p>
              <button
                type="button"
                aria-label={muted ? "BGMと効果音を出す" : "BGMと効果音を消す"}
                onClick={toggleMute}
                className="icon-btn h-11 w-11"
              >
                <IconVolume muted={muted} />
              </button>
            </div>
            <section className="upper-screen" aria-label="探し方を選ぶ">
              <div className="upper-inner px-4 py-6">
                <div className="flex justify-center">
                  <QuestBanner />
                </div>
                <p className="font-pop mt-5 text-center text-xl text-white [text-shadow:0_2px_0_#14275c,0_4px_10px_rgba(20,39,92,0.6)]">
                  取り憑いてる妖怪を探そう！
                </p>
                <button
                  type="button"
                  onClick={openCamera}
                  className="menu-btn menu-red mt-6 px-6 py-5 text-2xl"
                >
                  <IconCamera />
                  <span className="flex flex-col items-start leading-tight">
                    カメラで撮る
                    <span className="text-sm font-bold">今ここで友達の顔を撮る</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={openFilePicker}
                  disabled={checkingFace}
                  className="menu-btn menu-white mt-4 px-6 py-5 text-2xl disabled:opacity-60"
                >
                  <IconImage />
                  <span className="flex flex-col items-start leading-tight">
                    写真を選ぶ
                    <span className="text-sm font-bold text-[#3d5a99]">
                      スマホの写真フォルダの写真から探す
                    </span>
                  </span>
                </button>
                <p className="mt-5 text-center text-xs leading-relaxed font-bold text-white [text-shadow:0_1px_3px_rgba(20,39,92,0.9)]">
                  どちらも本物の顔だけに妖怪が取り憑くよ。
                  <br />
                  イラスト・画面・印刷物の顔では出てこないよ。
                  <br />
                  写真はこの端末の中だけで処理されます。
                </p>
              </div>
            </section>
          </div>
        )}

        {/* ---------------- カメラ ---------------- */}
        {screen === "camera" && (
          <div className="anim-screen-enter -mx-4 pt-4 pb-10 text-white">
            <div className="mb-3 flex items-center justify-between gap-2 px-3">
              <button
                type="button"
                aria-label="ホームに戻る"
                onClick={backHomeFromCamera}
                className="icon-btn font-pop h-11 shrink-0 gap-1 px-4 text-base whitespace-nowrap text-[#14275c]"
              >
                <span aria-hidden="true">←</span>
                戻る
              </button>
              <p className="font-pop note-outline text-lg whitespace-nowrap">顔を枠に入れてね</p>
              <button
                type="button"
                aria-label={muted ? "BGMと効果音を出す" : "BGMと効果音を消す"}
                onClick={toggleMute}
                className="icon-btn h-11 w-11"
              >
                <IconVolume muted={muted} />
              </button>
            </div>

            <section className="upper-screen upper-screen--lens mt-1" aria-label="レンズ画面">
              <div className="upper-inner upper-inner--lens px-0 py-2">
            <div className="flex justify-center">
              <QuestBanner />
            </div>
            <WatchLens cover={cameraReady ? "open" : "closed"} tier={watchTier} accent={lensPalette.accent}>
              <video
                ref={attachVideo}
                playsInline
                muted
                className="h-full w-full object-cover"
                style={facing === "user" ? { transform: "scaleX(-1)" } : undefined}
              />
              {/* 顔ガイド枠 */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="aspect-square h-[72%] rounded-full border-4 border-dashed border-cyan-100/90 shadow-[0_0_0_9999px_rgba(46,16,101,0.22)]" />
              </div>
              <LensRings className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 opacity-70" />
              {!cameraReady && !cameraError && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <p className="font-pop rounded-full bg-black/50 px-4 py-2 text-white">カメラ起動中…</p>
                </div>
              )}
              {livenessPrompt && (
                <div className="pointer-events-none absolute inset-x-0 bottom-10 flex items-center justify-center">
                  <p
                    role="status"
                    className="font-pop anim-pop-in rounded-full border-[3px] border-[#14275c] bg-white px-3 py-1.5 text-sm whitespace-nowrap text-[#14275c] shadow-[0_4px_0_#14275c]"
                  >
                    顔を少し左右に動かしてね
                  </p>
                </div>
              )}
              {cameraError && (
                <div className="absolute inset-0 flex flex-col items-center justify-start gap-1 overflow-y-auto bg-[#2e1065]/95 px-12 pt-[17%] pb-3 text-center">
                  <p className="font-pop text-sm leading-snug text-white">{cameraError.title}</p>
                  <p className="text-[10px] leading-tight text-purple-100">{cameraError.body}</p>
                  <button
                    type="button"
                    onClick={() => void startCamera(facing)}
                    className="btn-sun px-2.5 py-1 text-[11px] whitespace-nowrap"
                  >
                    <IconCamera />
                    もう一度カメラを起動
                  </button>
                  <div className="flex w-[144px] flex-col gap-1">
                    <button
                      type="button"
                      onClick={openFilePicker}
                      className="btn-primary px-2 py-1 text-[11px] whitespace-nowrap"
                    >
                      <IconImage />
                      写真を選ぶ
                    </button>
                    <button
                      type="button"
                      aria-label="ホームに戻る"
                      onClick={backHomeFromCamera}
                      className="btn-ghost font-pop px-2 py-1 text-[11px] whitespace-nowrap"
                    >
                      ← 戻る
                    </button>
                  </div>
                </div>
              )}
            </WatchLens>

              </div>
            </section>
            <Hinge />
            <section className="lower-panel mx-2 px-4 py-4" aria-label="撮影パネル">
            <p className="font-pop note-outline mb-3 text-center" role="status">
              {livenessPrompt
                ? "顔を少し動かしてね"
                : checkingFace
                  ? "顔を確認中…"
                  : "シャッターボタンを押してね！"}
            </p>
            <div className="flex items-center justify-between px-2">
              <button
                type="button"
                aria-label="カメラを切り替える"
                disabled={checkingFace}
                onClick={() => {
                  const next: Facing = facing === "environment" ? "user" : "environment";
                  setFacing(next);
                  void startCamera(next);
                }}
                className="icon-btn h-14 w-14 flex-col"
              >
                <IconSwitch />
              </button>
              <button
                type="button"
                aria-label="シャッター"
                disabled={!cameraReady || checkingFace}
                onClick={shoot}
                className="shutter-watch h-24 w-24"
              >
                <span className="shutter-slot" aria-hidden="true" />
                <span className="shutter-core mt-3 h-14 w-14" aria-hidden="true" />
              </button>
              <div className="w-14 text-center text-[11px] font-bold whitespace-nowrap text-purple-100">
                {facing === "environment" ? "背面カメラ" : "前面カメラ"}
              </div>
            </div>
            <button
              type="button"
              onClick={openFilePicker}
              disabled={checkingFace}
              className="menu-btn menu-white mt-4 w-full px-3 py-3 text-base disabled:opacity-60"
            >
              <IconImage />
              写真を選ぶ
            </button>
            <p className="mt-2 text-center text-xs font-bold text-white [text-shadow:0_1px_3px_rgba(20,39,92,0.9)]">
              スマホの写真フォルダの写真でも妖怪を探せるよ
            </p>
            </section>
          </div>
        )}

        {/* ---------------- スキャン中 ---------------- */}
        {screen === "scanning" && photo && (
          <div className="anim-screen-enter -mx-4 pt-4 pb-10 text-white">
            <p
              className="font-pop note-outline mb-3 text-center text-lg"
              role="status"
            >
              {scanPhase === "tame" ? "……！？" : "妖怪をさがしています…"}
            </p>
            <section className="upper-screen upper-screen--lens" aria-label="スキャン画面">
              <div className="upper-inner upper-inner--lens px-0 py-2">
            <div className="flex justify-center">
              <QuestBanner />
            </div>
            <WatchLens cover="open" tame={scanPhase === "tame"} tier={watchTier} accent={lensPalette.accent} spin={scanPhase === "scan"}>
              <img src={photo} alt="撮影した写真" className="h-full w-full object-cover" />
              {/* 紫の光：レンズ内も発光。タメでは中心へ収束する */}
              <div
                className="absolute inset-0 bg-purple-600/30 mix-blend-screen"
                style={{ opacity: scanPhase === "tame" ? 0.35 : 1, transition: "opacity 0.45s ease" }}
                aria-hidden="true"
              />
              <div
                className={`pointer-events-none absolute inset-0 ${scanPhase === "tame" ? "anim-converge" : "anim-purple-glow"}`}
                style={{
                  background:
                    "radial-gradient(circle at 50% 46%, rgba(216,180,254,0.85) 0%, rgba(168,85,247,0.5) 34%, rgba(124,58,237,0.18) 60%, rgba(76,29,149,0) 80%)",
                }}
                aria-hidden="true"
              />
              {scanPhase === "scan" && (
                <div className="anim-scan-sweep absolute left-0 h-1.5 w-full bg-purple-100 shadow-[0_0_20px_8px_rgba(168,85,247,0.9)]" />
              )}
              <div
                className="absolute inset-0 flex items-center justify-center"
                style={{
                  transform: scanPhase === "tame" ? "scale(0.72)" : "scale(1)",
                  transition: "transform 0.55s cubic-bezier(0.55,0,0.85,0.4)",
                }}
              >
                <LensRings fast purple className="h-56 w-56 drop-shadow-[0_0_18px_rgba(168,85,247,0.95)]" />
              </div>
              {scanPhase === "tame" && (
                <div className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
                  <span className="anim-heartbeat block h-5 w-5 rounded-full bg-white shadow-[0_0_26px_12px_rgba(216,180,254,0.95)]" />
                </div>
              )}
              <LightParticles />
            </WatchLens>
              </div>
            </section>
            <Hinge />
            <section className="lower-panel mx-2 px-4 py-5" aria-label="スキャンパネル">
            <p className="font-pop note-outline text-center text-lg">
              {scanPhase === "tame" ? "ドクン…ドクン…" : "ピピッ…ピピッ…"}
            </p>
            </section>
          </div>
        )}


        {/* ---------------- 結果 ---------------- */}
        {screen === "result" && photo && yokai && (
          <div className="anim-screen-enter pt-3 pb-10">
            <section className="upper-screen" aria-label="結果画面">
            <div className="relative">
              <div
                className="relative aspect-[3/4] w-full overflow-hidden rounded-[18px] border-[3px]"
                style={{ borderColor: resultTheme.color }}
              >
                <img src={photo} alt="撮影した写真" className="h-full w-full object-cover" />
                {isLegendResult ? (
                  <span className="font-pop anim-pop-in absolute right-3 top-3 whitespace-nowrap rounded-full border-[3px] border-[#14275c] bg-gradient-to-r from-purple-800 via-purple-600 to-purple-500 px-3 py-1 text-xs text-white shadow-[0_3px_0_#14275c]">
                    ★ 伝説の妖怪が現れた！ ★
                  </span>
                ) : yokai.rank === "S" ? (
                  <span className="font-pop anim-pop-in absolute right-3 top-3 whitespace-nowrap rounded-full border-[3px] border-[#14275c] bg-gradient-to-r from-amber-300 to-yellow-400 px-3 py-1 text-xs text-[#5c3d00] shadow-[0_3px_0_#14275c]">
                    ★ Sランクの妖怪だ！ ★
                  </span>
                ) : null}
              </div>
              {/* 妖怪の姿は顔を隠さないよう右下に小さく（写真にエフェクトは重ねない） */}
              <div
                className="anim-pop-in pointer-events-none absolute right-2 bottom-[25%] w-[32%] max-w-[8.5rem]"
                aria-hidden="true"
              >
                <YokaiArt
                  yokai={yokai}
                  imgClassName="w-full"
                  imgStyle={{ filter: "drop-shadow(0 8px 12px rgba(20,39,92,0.45))" }}
                  fallback={
                    <svg
                      viewBox="0 0 100 100"
                      className="w-full"
                      style={{ filter: "drop-shadow(0 8px 12px rgba(20,39,92,0.45))" }}
                    >
                      <path
                        d={yokai.silhouette}
                        fill={yokai.id === "enma" ? "#171321" : resultTheme.color}
                        stroke={yokai.id === "enma" ? "#ffd54a" : "#ffffff"}
                        strokeWidth="2.6"
                        strokeLinejoin="round"
                      />
                    </svg>
                  }
                />
              </div>
              {gekishaShown && recordInfo?.isNewSpecies && (
                <span className="font-pop anim-pop-in absolute left-3 top-3 -rotate-6 rounded-full bg-[var(--red)] px-3 py-1 text-sm text-white shadow">
                  メダルゲット！
                </span>
              )}
              {/* 出現の少し後にスタンプ風にドンと出る「○○を激写した！」 */}
              {gekishaShown && (
                <div
                  className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-3"
                  role="status"
                  aria-live="polite"
                >
                  <div
                    className="gekisha-stamp font-pop relative max-w-full px-2.5 py-2"
                    style={{
                      background: `linear-gradient(180deg, ${resultTheme.deep} 0%, ${resultTheme.color} 135%)`,
                    }}
                  >
                    {/* 文字と種族カラーの間に白い帯を挟んで見やすく */}
                    <div className="gekisha-stamp-band">
                      <span
                        className="gekisha-stamp-text"
                        style={{
                          color: resultTheme.deep,
                          fontSize: `clamp(18px, ${Math.min(7.4, 60 / (yokai.name.length + 6))}vw, 38px)`,
                        }}
                      >
                        {yokai.name}を激写した！
                      </span>
                      {questClear && (
                        <span className="gekisha-stamp-quest">🎯 お題クリア！</span>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            </section>
            <Hinge />
            <section
              className="lower-panel px-4 pt-6 pb-5"
              aria-label="結果パネル"
              style={{ background: tribeBackground(resultTheme), borderColor: resultTheme.deep }}
            >
            <div>
              {/* 白い帯の上に濃い文字で、種族カラー背景でもはっきり読めるように */}
              <h2
                className="font-pop mx-auto w-fit max-w-full rounded-[22px] border-4 border-[#14275c] bg-white px-6 py-3 text-center leading-[1.18] shadow-[0_6px_0_#14275c]"
                style={{
                  fontSize: `clamp(26px, ${Math.min(12.5, 92 / (yokai.name.length + 1))}vw, 46px)`,
                }}
              >
                <span style={{ color: resultTheme.deep }}>{yokai.name}が</span>
                <br />
                <span className="text-[#14275c]">取り憑いてる！</span>
              </h2>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <span
                  className="tribe-badge font-pop text-sm"
                  style={{
                    backgroundColor: resultTheme.color,
                    color: resultTheme.ink,
                    textShadow:
                      resultTheme.ink === "#ffffff"
                        ? "0 1px 0 rgba(20,39,92,.8), 1px 0 0 rgba(20,39,92,.5), -1px 0 0 rgba(20,39,92,.5)"
                        : "0 1px 0 rgba(255,255,255,.55)",
                  }}
                >
                  {yokai.tribe}
                </span>
                {yokai.no !== null && (
                  <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-white px-3 py-1 text-sm text-[#14275c] shadow-[0_3px_0_#14275c]">
                    No.{String(yokai.no).padStart(3, "0")}
                  </span>
                )}
                <span className="rank-badge font-pop" aria-label={`ランク ${yokai.rank}`}>
                  {yokai.rank}
                </span>
                <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-white px-3 py-1 text-sm text-[#14275c] shadow-[0_3px_0_#14275c]">
                  <Stars count={RARITY_STARS[yokai.rarity]} /> {yokai.rarity}
                </span>
                {/* 好物：白い帯の上に濃い文字で、写真を隠さずはっきり読めるように */}
                <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-white px-3.5 py-1 text-base text-[#14275c] shadow-[0_3px_0_#14275c]">
                  好物：{yokai.favorite}
                </span>
                {entriesById.get(yokai.id) && (
                  <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-white px-3 py-1 text-sm text-[#14275c] shadow-[0_3px_0_#14275c]">
                    これまで {entriesById.get(yokai.id)?.count} 回撮影
                  </span>
                )}
              </div>

              {/* 妖怪メダル獲得（激写スタンプの後に出る。新規は回転して光る演出） */}
              {gekishaShown && (recordInfo?.isNewSpecies ? (
                <div
                  className="anim-pop-in relative mt-5 overflow-hidden rounded-[var(--radius)] border-4 px-4 py-4 text-center"
                  style={{
                    borderColor: resultTheme.color,
                    background: `radial-gradient(90% 90% at 50% 18%, #ffffff 0%, ${resultTheme.light} 58%, ${hexToRgba(resultTheme.color, 0.55)} 100%)`,
                    boxShadow: `0 0 36px ${hexToRgba(resultTheme.color, 0.65)}, 0 6px 0 ${hexToRgba(resultTheme.deep, 0.7)}`,
                  }}
                >
                  <TribeRays theme={resultTheme} className="left-1/2 top-2 h-56 w-56 -translate-x-1/2" />
                  <span className="anim-sparkle absolute left-[10%] top-3 text-2xl" style={{ color: resultTheme.deep }} aria-hidden="true">✦</span>
                  <span className="anim-sparkle absolute right-[12%] top-6 text-xl" style={{ color: resultTheme.color, animationDelay: "0.25s" }} aria-hidden="true">✦</span>
                  <span className="anim-sparkle absolute bottom-4 left-[16%] text-lg" style={{ color: resultTheme.deep, animationDelay: "0.45s" }} aria-hidden="true">✦</span>
                  <div className="relative flex justify-center">
                    <div className="anim-medal-get">
                      <YokaiMedal yokai={yokai} className="h-32 w-32" />
                    </div>
                  </div>
                  <p className="font-pop pop-outline-light relative mt-2.5 text-[23px] leading-snug text-[#14275c]">
                    {yokai.name}の妖怪メダルをゲット！
                  </p>
                  <p className="relative mt-0.5 text-sm font-bold text-[#33475c]">
                    {(yokai.watchTier ?? 0) >= 1
                      ? `零式の妖怪メダル（${recordInfo.zeroCount} / ${ZERO_YOKAI.length} 枚）`
                      : `妖怪メダル（${recordInfo.speciesCount} / ${YOKAI.length} 枚）`}
                  </p>
                </div>
              ) : recordInfo ? (
                <div
                  className="mt-5 flex items-center justify-center gap-3 rounded-[var(--radius)] border-[3px] px-4 py-3"
                  style={{
                    borderColor: resultTheme.deep,
                    background: `linear-gradient(180deg, #ffffff 0%, ${resultTheme.light} 100%)`,
                    boxShadow: `0 4px 0 ${hexToRgba(resultTheme.deep, 0.8)}`,
                  }}
                >
                  <YokaiMedal yokai={yokai} badges={false} className="h-14 w-14" />
                  <div>
                    <p className="font-pop text-[15px] text-[#14275c]">
                      {yokai.name}のメダルは持ってるよ
                    </p>
                    <p className="text-xs font-bold text-[#33475c]">
                      これまで{entriesById.get(yokai.id)?.count ?? 0}回撮影
                    </p>
                  </div>
                </div>
              ) : (
                !recordFailed && (
                  <p className="font-pop mx-auto mt-5 w-fit rounded-full bg-[#14275c]/70 px-3.5 py-1 text-center text-sm text-white" role="status">
                    メダル図鑑に記録中…
                  </p>
                )
              ))}

              {/* 封印妖怪を新規ゲットした直後の鍵外れ演出（メダルゲットの後にその場で） */}
              <div ref={sealRevealRef}>
                {/* 封印の鍵が1つ開いた（事前には封印妖怪は特定できない） */}
                {sealRevealShown &&
                  recordInfo?.locksOpened
                    .filter((opened) => opened < 8)
                    .map((opened, i) => (
                      <div
                        key={`lock-${i}-${opened}`}
                        className="anim-pop-in mt-4 rounded-[var(--radius)] border-4 border-[#14275c] bg-white px-4 py-4 text-center shadow-[0_6px_0_#14275c]"
                      >
                        <LegendSealScene opened={opened} animateNewest flyingMedal={yokai} muted={muted} />
                        <p className="font-pop mt-3 inline-block rounded-full bg-[#14275c] px-4 py-1 text-base text-white">
                          🔓 レジェンド妖怪の封印の鍵が開いた！
                        </p>
                        <div className="mt-2 flex items-center justify-center gap-2">
                          <SealLockProgress opened={opened} />
                          <span className="font-pop text-base text-[#14275c]">{opened}/8</span>
                        </div>
                        <p className="mt-1 text-sm font-bold text-[#33475c]">
                          {yokai.name}のメダルが鍵穴に入って、鎖が1本外れたよ。あと{8 - opened}つ開くと封印が解ける…！
                        </p>
                      </div>
                    ))}

                {/* 8体目：封印が全部解けてレジェンドが仲間になった */}
                {sealRevealShown &&
                  recordInfo?.justUnlockedLegends.map((legendId) => {
                    const legend = YOKAI_BY_ID.get(legendId);
                    if (!legend) return null;
                    return (
                      <div
                        key={legendId}
                        className="anim-pop-in relative mt-4 overflow-hidden rounded-[var(--radius)] border-4 border-amber-300 bg-gradient-to-b from-[#24104d] via-[#4c1d95] to-[#b45309] px-4 py-4 text-center text-white shadow-[0_0_36px_rgba(255,213,74,0.65),0_6px_0_#14275c]"
                      >
                        <LightParticles legend />
                        <LegendSealScene
                          opened={8}
                          legend={legend}
                          animateNewest
                          flyingMedal={yokai}
                          muted={muted}
                          className="relative"
                        />
                        <p className="font-pop relative mt-3 inline-block rounded-full bg-white px-4 py-1 text-lg text-[#14275c]">
                          🔓 封印が解けた！
                        </p>
                        <p className="font-pop relative mt-2 text-xl">
                          レジェンド妖怪 {legend.name}が仲間になった！
                        </p>
                        <p className="relative mt-1 text-sm font-bold text-amber-100">
                          ゲットした{yokai.name}のメダルで、最後の鍵が開いたよ！
                        </p>
                        <div className="relative mt-2 flex justify-center">
                          <div className="anim-medal-get">
                            <YokaiMedal yokai={legend} className="h-24 w-24" />
                          </div>
                        </div>
                        <p className="font-pop relative mt-1 text-[#ffd94d]">
                          {legend.name}の妖怪メダルをゲット！
                        </p>
                      </div>
                    );
                  })}
              </div>

              {/* 全223種コンプリートで零式ゲット（追加妖怪が見えるようになる） */}
              {gekishaShown && recordInfo?.justUnlockedZeroWatch && (
                <div className="anim-pop-in relative mt-4 overflow-hidden rounded-[var(--radius)] border-4 border-[#14275c] bg-gradient-to-b from-[#0d1017] via-[#232733] to-[#0e4d8f] px-4 py-4 text-center text-white shadow-[0_0_36px_rgba(56,214,245,0.65),0_6px_0_#14275c]">
                  <LightParticles legend />
                  <p className="font-pop relative text-[22px] leading-snug">
                    ⌚✨ 妖怪ウォッチ零式を
                    <br />
                    ゲットした！
                  </p>
                  <p className="relative mt-1 text-sm font-bold text-cyan-100">
                    全223種コンプリートのごほうび！ウォッチが零式に変わって、今まで見えなかった妖怪が見えるようになったよ。大辞典に新しいページが増えたよ！
                  </p>
                </div>
              )}

              {/* 零式の追加妖怪を全部集めた */}
              {gekishaShown && recordInfo?.justCompletedZero && (
                <div className="anim-pop-in relative mt-4 overflow-hidden rounded-[var(--radius)] border-4 border-amber-300 bg-gradient-to-b from-[#24104d] via-[#4c1d95] to-[#b45309] px-4 py-4 text-center text-white shadow-[0_0_36px_rgba(255,213,74,0.65),0_6px_0_#14275c]">
                  <LightParticles legend />
                  <p className="font-pop relative text-[22px] leading-snug">
                    🎉 零式の妖怪も
                    <br />
                    全部集めた！
                  </p>
                  <p className="relative mt-1 text-sm font-bold text-amber-100">
                    零式で見える妖怪{recordInfo.zeroCount}体、コンプリート！すごい！
                  </p>
                </div>
              )}

              {gekishaShown && questClear && (
                <div className="anim-pop-in mt-4 overflow-hidden rounded-[var(--radius)] border-[3px] border-[#14275c] bg-white px-4 py-3.5 text-center shadow-[0_5px_0_#14275c]">
                  <p className="font-pop text-lg text-[#14275c]">🎯 今日のお題クリア！</p>
                  <p className="mt-1 text-sm font-bold text-[#33475c]">
                    お題の{quest.tribe}の妖怪を激写したよ！
                  </p>
                </div>
              )}

              {gekishaShown && recordInfo && recordInfo.questStreak > 0 && questClear && (
                <p className="font-pop anim-pop-in mx-auto mt-4 w-fit rounded-full bg-[#14275c]/70 px-3.5 py-1 text-center text-sm text-white">
                  🔥 お題{recordInfo.questStreak}日連続クリア中！
                </p>
              )}

              {gekishaShown && recordInfo?.justUnlockedEnma && (
                <div className="anim-pop-in mt-4 rounded-[var(--radius)] border-4 border-amber-300 bg-gradient-to-r from-[#171321] via-[#3a2c07] to-[#d4a017] px-4 py-4 text-center text-white shadow-[0_0_36px_rgba(255,213,74,0.65)]">
                  <div className="flex justify-center">
                    <div className="anim-medal-get">
                      <YokaiMedal yokai={ENMA} className="h-24 w-24" />
                    </div>
                  </div>
                  <p className="font-pop mt-2 text-xl">👑 全223種コンプリート！</p>
                  <p className="font-pop mt-1 text-lg">エンマ大王が仲間になった！</p>
                  <p className="font-pop mt-1 text-[#ffd94d]">エンマ大王の妖怪メダルをゲット！</p>
                </div>
              )}
              {gekishaShown && badgeUnlocked && (
                <div className="font-pop anim-pop-in mt-4 rounded-[var(--radius)] border-2 border-[var(--yellow)] bg-[var(--surface)] px-4 py-3 text-center shadow">
                  🏅 記念バッジ「{badgeUnlocked.label}」をゲット！
                  <span className="block text-sm font-normal text-[var(--dim)]">{badgeUnlocked.note}</span>
                </div>
              )}
              {recordFailed && (
                <div className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] px-4 py-3 text-sm shadow">
                  メダル図鑑への記録に失敗しました。
                  <button
                    type="button"
                    className="font-pop ml-2 text-[var(--accent)] underline"
                    onClick={() =>
                      record.mutate({
                        yokaiId: yokai.id,
                        date: localDateString(),
                        questClear,
                      })
                    }
                  >
                    もう一度記録する
                  </button>
                </div>
              )}
              {saveNote && (
                <p role="status" className="font-pop mx-auto mt-3 w-fit rounded-full bg-[#14275c]/70 px-3.5 py-1 text-center text-sm text-white">
                  {saveNote}
                </p>
              )}

              <button
                type="button"
                onClick={() => void saveResult()}
                disabled={saving}
                className="menu-btn menu-red mt-5 px-6 py-4 text-lg"
              >
                <IconDownload />
                {saving ? "作成中…" : "結果画像を保存"}
              </button>
              <div className="mt-3">
                <ShareButtons
                  text={resultShareText}
                  makeFile={makeResultFile}
                  primaryLabel="結果をシェア"
                />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={openLens}
                  className="menu-btn menu-cyan px-4 py-3"
                >
                  <IconCamera />
                  もう一度探す
                </button>
                <button
                  type="button"
                  onClick={openZukan}
                  className="menu-btn menu-yellow px-4 py-3"
                >
                  <IconBook />
                  メダル図鑑を見る
                </button>
              </div>
              <button
                type="button"
                onClick={() => setScreen("home")}
                className="font-pop mx-auto mt-3 block w-fit rounded-full bg-[#14275c]/70 px-4 py-1.5 text-sm text-white underline"
              >
                ホームに戻る
              </button>
            </div>
            </section>
          </div>
        )}

        {/* ---------------- 妖怪大辞典（表紙＋本のページ） ---------------- */}
        {screen === "zukan" && (
          <div className="anim-screen-enter pt-4 pb-10">
            <div className="mb-4 flex items-center justify-between gap-2">
              <button
                type="button"
                aria-label="ホームに戻る"
                onClick={() => setScreen("home")}
                className="icon-btn h-11 w-11 shrink-0"
              >
                <IconBack />
              </button>
              <p className="head-outline text-[20px] whitespace-nowrap">妖怪大辞典</p>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="chip-soft font-pop rounded-full px-2.5 py-1.5 text-xs whitespace-nowrap">
                  メダル {speciesCount} / {YOKAI.length} 枚
                </span>
                <button
                  type="button"
                  aria-label={muted ? "BGMと効果音を出す" : "BGMと効果音を消す"}
                  onClick={toggleMute}
                  className="icon-btn h-10 w-10 shrink-0"
                >
                  <IconVolume muted={muted} />
                </button>
              </div>
            </div>

            {!zukanOpen ? (
              /* ---------- 表紙 ---------- */
              <section className="book-cover px-6 pt-10 pb-8 text-center" aria-label="妖怪大辞典の表紙">
                <span className="absolute left-8 top-6 text-2xl text-[#ffd54a]" aria-hidden="true">✦</span>
                <span className="absolute right-8 top-10 text-xl text-[#ffd54a]" aria-hidden="true">✦</span>
                <span className="absolute bottom-24 left-10 text-lg text-[#c99cff]" aria-hidden="true">✦</span>
                <span className="absolute bottom-32 right-10 text-2xl text-[#c99cff]" aria-hidden="true">✦</span>
                <span className="anim-twinkle absolute left-12 top-24 text-lg text-[#ffd54a]" aria-hidden="true">✦</span>
                <span className="anim-twinkle absolute right-12 top-28 text-lg text-white" style={{ animationDelay: "0.7s" }} aria-hidden="true">✦</span>
                <p className="font-pop text-sm tracking-[0.35em] text-[#ffe9a8]">妖怪メダル図鑑</p>
                <h2 className="logo-title mt-3 text-[58px]">
                  妖怪
                  <span className="accent">大</span>
                  <span className="accent2">辞典</span>
                </h2>
                <div className="relative mx-auto mt-6 h-36 w-36">
                  <TribeRays theme={SPECIAL_THEME} className="-inset-8" />
                  <YokaiMedal
                    yokai={heroYokai[0] as Yokai}
                    className="relative h-40 w-40"
                  />
                </div>
                <p className="font-pop mt-6 text-lg text-white">
                  メダル {speciesCount} / {YOKAI.length} 枚
                </p>
                <div
                  className="mx-auto mt-2.5 h-5 w-full max-w-xs overflow-hidden rounded-full border-[3px] border-[#d4a017] bg-[#12082e]"
                  role="progressbar"
                  aria-valuenow={speciesCount}
                  aria-valuemin={0}
                  aria-valuemax={YOKAI.length}
                  aria-label="メダル図鑑の進み具合"
                >
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#d4a017] to-[#ffd54a] transition-all duration-500"
                    style={{ width: `${(speciesCount / YOKAI.length) * 100}%` }}
                  />
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-white px-3.5 py-1 text-sm text-[#14275c] shadow-[0_3px_0_#14275c]">
                    📸 撮影 {totalShots}回
                  </span>
                  {questStreak > 0 && (
                    <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-[#ff4d5e] px-3.5 py-1 text-sm text-white shadow-[0_3px_0_#14275c]">
                      🔥 お題{questStreak}日連続
                    </span>
                  )}
                </div>
                <p className="mt-3 text-sm font-bold text-purple-200">
                  {collection.isPending
                    ? "妖怪メダルを集めよう！"
                    : watchTier >= 1
                      ? zeroCount >= ZERO_YOKAI.length
                        ? "🎉 零式の妖怪も全部集めた！"
                        : `⌚ 零式の妖怪メダル ${zeroCount} / ${ZERO_YOKAI.length} 枚・あと${ZERO_YOKAI.length - zeroCount}枚でコンプリート！`
                      : remainingSpecies > 0
                        ? `あと${remainingSpecies}枚でコンプリート！`
                        : "全223枚コンプリート！"}
                </p>
                <button
                  type="button"
                  onClick={() => setZukanOpen(true)}
                  className="menu-btn menu-yellow mx-auto mt-6 max-w-xs px-6 py-4 text-xl"
                >
                  <IconBook />
                  辞典をひらく
                </button>
              </section>
            ) : (
              /* ---------- 中身：本のページ ---------- */
              <section className="lower-panel px-3 pt-4 pb-4" aria-label="妖怪大辞典の中身">
                <div className="mb-3 flex flex-wrap items-center justify-center gap-2">
                  {questStreak > 0 && (
                    <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-[#ff4d5e] px-3.5 py-1 text-sm text-white shadow-[0_3px_0_#14275c]">
                      🔥 お題{questStreak}日連続
                    </span>
                  )}
                  <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-white px-3.5 py-1 text-sm text-[#14275c] shadow-[0_3px_0_#14275c]">
                    撮影 {totalShots}回
                  </span>
                </div>
                {/* 検索・フィルタ（辞典の見た目を壊さない紙風UI） */}
                <div>
                  <label className="sr-only" htmlFor="zukan-search">妖怪の名前で検索</label>
                  <input
                    id="zukan-search"
                    type="search"
                    value={zukanSearch}
                    onChange={(e) => setZukanSearch(e.target.value)}
                    placeholder="名前で検索（例：ジバニャン）"
                    className="font-pop w-full rounded-full border-[3px] border-[#14275c] bg-white px-4 py-2.5 text-sm text-[#14275c] shadow-[0_3px_0_#14275c] outline-none placeholder:text-[#8aa3b8]"
                  />
                  <div className="mt-2.5 flex flex-wrap items-center gap-2" role="group" aria-label="登録状況でしぼり込む">
                    {(
                      [
                        ["all", "すべて"],
                        ["found", "登録済み"],
                        ["missing", "未登録"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={discoveredFilter === value}
                        onClick={() => setDiscoveredFilter(value)}
                        className="tribe-tab font-pop text-sm"
                        style={{ backgroundColor: "#14275c" }}
                      >
                        {label}
                      </button>
                    ))}
                    {searching && (
                      <button
                        type="button"
                        onClick={() => {
                          setZukanSearch("");
                          setDiscoveredFilter("all");
                        }}
                        className="font-pop py-1 text-xs text-purple-100 underline"
                      >
                        検索をやめてページに戻る
                      </button>
                    )}
                  </div>
                </div>

                {collection.isPending ? (
                  <p className="mt-10 text-center text-sm text-purple-100">妖怪大辞典を読み込み中…</p>
                ) : collection.isError ? (
                  <div className="mt-10 text-center">
                    <p className="text-sm text-purple-100">妖怪大辞典を読み込めませんでした。</p>
                    <button
                      type="button"
                      onClick={() => void collection.refetch()}
                      className="btn-primary mx-auto mt-3 px-5 py-2.5"
                    >
                      もう一度読み込む
                    </button>
                  </div>
                ) : searching ? (
                  /* 検索結果ページ */
                  <div className="book-page anim-page-next mt-4 px-3 pt-4 pb-5">
                    <p className="font-pop text-center text-base text-[#14275c]">
                      🔍 検索結果 {searchResults.length}体
                    </p>
                    <p className="mt-1 text-center text-xs font-bold text-[#5f74a3]">
                      メダルをタップすると辞典のページが開くよ
                    </p>
                    {searchResults.length === 0 ? (
                      <p className="font-pop py-10 text-center text-sm text-[#5f74a3]">
                        見つからなかったよ。名前を変えてみてね。
                      </p>
                    ) : (
                      <div className="mt-4 grid grid-cols-3 gap-x-2 gap-y-4">
                        {searchResults.map((y) => renderMedalCell(y))}
                      </div>
                    )}
                  </div>
                ) : (
                  /* 種族ページ＋右端インデックスタブ */
                  <div className="mt-4 flex items-start">
                    <div
                      key={currentPage.key}
                      className={`book-page min-w-0 flex-1 px-3 pt-4 pb-5 ${
                        currentPage.special ? "book-page--special" : ""
                      } ${pageDir === "next" ? "anim-page-next" : "anim-page-prev"}`}
                    >
                      <div
                        className="font-pop flex items-center justify-between gap-2 rounded-full border-[3px] border-[#14275c] px-4 py-2 shadow-[0_3px_0_#14275c]"
                        style={{
                          background:
                            currentPage.special && !currentPage.zero && enmaJoined
                              ? "linear-gradient(90deg,#171321 0%,#d4a017 160%)"
                              : `linear-gradient(90deg, ${currentPage.theme.deep} 0%, ${currentPage.theme.color} 160%)`,
                          color:
                            currentPage.special && !currentPage.zero && enmaJoined
                              ? "#ffe9a8"
                              : "#ffffff",
                          textShadow:
                            "0 1px 0 rgba(20,39,92,.85), 1px 0 0 rgba(20,39,92,.55), -1px 0 0 rgba(20,39,92,.55)",
                        }}
                      >
                        <span className="flex items-center gap-2 text-base">
                          <span
                            aria-hidden="true"
                            className="flex h-8 w-8 items-center justify-center rounded-full border-[3px] border-[#14275c] bg-white text-sm text-[#14275c]"
                          >
                            {currentPage.zero ? "零" : currentPage.special ? (enmaJoined ? "王" : "★") : (TRIBE_MARK[currentPage.label] ?? "妖")}
                          </span>
                          {currentPage.zero ? "⌚ 零式の妖怪" : currentPage.special ? "★ その他ページ" : currentPage.label}
                        </span>
                        <span className="text-xs font-bold whitespace-nowrap">
                          {currentPage.members.filter((y) => entriesById.has(y.id)).length} /{" "}
                          {currentPage.members.length} 枚
                        </span>
                      </div>

                      {currentPage.special && enmaJoined && (
                        <button
                          type="button"
                          onClick={() => setSelectedMedal(ENMA)}
                          aria-label="エンマ大王のメダルの詳細を見る"
                          className="mt-4 flex w-full items-center gap-3 rounded-[20px] border-4 border-amber-300 bg-gradient-to-r from-[#171321] via-[#3a2c07] to-[#d4a017] px-3 py-3 text-left text-white shadow-[0_5px_0_rgba(23,19,33,0.9)] transition-transform active:scale-[0.99]"
                        >
                          <YokaiMedal
                            yokai={ENMA}
                            discovered
                            className="h-[4.5rem] w-[4.5rem] shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-pop text-base">👑 エンマ大王の特別メダル</p>
                            <p className="text-xs leading-relaxed text-amber-100">
                              エンマ族・ランクS。レンズでごく稀に現れるよ！
                              {entriesById.get("enma") ? ` これまで${entriesById.get("enma")?.count}回` : ""}
                            </p>
                          </div>
                        </button>
                      )}

                      <div className="mt-4 grid grid-cols-3 gap-x-2 gap-y-4">
                        {currentPage.members.map((y) => renderMedalCell(y, currentPage.special))}
                      </div>

                      {/* レジェンド封印：鍵の進捗だけ（封印妖怪は特定できない） */}
                      {currentPage.special && !currentPage.zero && (
                        <div className="mt-6 space-y-3">
                          <p className="font-pop text-center text-sm text-amber-100">
                            🔒 レジェンド妖怪の封印
                          </p>
                          {currentPage.members
                            .filter((y) => y.isLegend)
                            .map((legend) => {
                              const joined = entriesById.has(legend.id);
                              const opened = joined ? 8 : sealOpenedCount(legend.id);
                              return (
                                <button
                                  key={legend.id}
                                  type="button"
                                  onClick={() => setSelectedMedal(legend)}
                                  aria-label={
                                    joined
                                      ? `${legend.name}のメダルの詳細を見る`
                                      : `No.${String(legend.no).padStart(3, "0")} レジェンド妖怪の封印。鍵が${opened}/8開いている`
                                  }
                                  className="block w-full rounded-[20px] border-[3px] border-[#14275c] bg-white px-3 py-3 text-left shadow-[0_4px_0_#14275c] transition-transform active:scale-[0.99]"
                                >
                                  <span className="flex items-center justify-between gap-2">
                                    <span className="font-pop text-sm text-[#14275c]">
                                      No.{String(legend.no).padStart(3, "0")} レジェンド妖怪
                                      {joined ? ` ${legend.name}` : ""}
                                    </span>
                                    <span
                                      className={`font-pop rounded-full px-2.5 py-0.5 text-xs ${
                                        joined
                                          ? "bg-amber-300 text-[#5c3d00]"
                                          : "bg-[#14275c] text-white"
                                      }`}
                                    >
                                      {joined ? "🔓 解放済み" : "🔒 封印中"}
                                    </span>
                                  </span>
                                  <span className="mt-2 flex flex-wrap items-center gap-2">
                                    <SealLockProgress opened={opened} />
                                    <span className="font-pop text-base text-[#14275c]">
                                      {opened}/8
                                    </span>
                                    <span className="text-xs font-bold text-[#33475c]">
                                      {joined
                                        ? "封印が解けて仲間になったよ！"
                                        : "鍵が8つ開くと封印が解けるよ"}
                                    </span>
                                  </span>
                                  <span className="mt-1.5 flex gap-1" aria-hidden="true">
                                    {Array.from({ length: 8 }, (_, i) => (
                                      <span
                                        key={i}
                                        className={`font-pop flex h-6 flex-1 items-center justify-center rounded-md border-2 text-[10px] ${
                                          i < opened
                                            ? "border-amber-500 bg-amber-100 text-[#5c3d00]"
                                            : "border-[#c3cedb] bg-[#eef2f6] text-[#5f7186]"
                                        }`}
                                      >
                                        {i < opened ? "🔓" : "？？？"}
                                      </span>
                                    ))}
                                  </span>
                                </button>
                              );
                            })}
                        </div>
                      )}

                      {currentPage.special && !currentPage.zero && watchTier < 1 && LEGACY_YOKAI.some((y) => entriesById.has(y.id)) && (
                        <div className="mt-6">
                          <p className="font-pop text-center text-sm text-amber-100">思い出枠（旧版で撮影）</p>
                          <div className="mt-2 grid grid-cols-3 gap-x-2 gap-y-4">
                            {LEGACY_YOKAI.filter((y) => entriesById.has(y.id)).map((y) => (
                              <button
                                key={y.id}
                                type="button"
                                onClick={() => setSelectedMedal(y)}
                                aria-label={`${y.name}のメダルの詳細を見る`}
                                className="relative flex flex-col items-center px-1 pt-1 text-center transition-transform active:scale-95"
                              >
                                <span className="book-slot block w-full max-w-[6.5rem]">
                                  <YokaiMedal
                                    yokai={y}
                                    className="w-full"
                                  />
                                </span>
                                <span className="mt-1 text-[10px] font-bold text-amber-100">
                                  {entriesById.get(y.id)?.count}回撮影
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <p
                        className={`mt-5 text-center text-xs font-bold ${
                          currentPage.special ? "text-amber-100" : "text-[#5f74a3]"
                        }`}
                      >
                        - {zukanPage + 1} / {zukanPages.length} ページ -
                      </p>
                    </div>

                    {/* 右端の種族インデックスタブ */}
                    <div className="flex flex-col gap-1.5 pt-3" role="group" aria-label="種族のページへジャンプ">
                      {zukanPages.map((page, i) => (
                        <button
                          key={page.key}
                          type="button"
                          aria-pressed={zukanPage === i}
                          aria-label={`${page.label}のページへ`}
                          onClick={() => goPage(i)}
                          className="index-tab"
                          style={{
                            backgroundColor:
                              page.special && !page.zero && enmaJoined
                                ? "#171321"
                                : page.theme.deep,
                            color:
                              page.special && !page.zero && enmaJoined
                                ? "#ffe9a8"
                                : "#ffffff",
                            textShadow:
                              "0 1px 0 rgba(20,39,92,.85), 1px 0 0 rgba(20,39,92,.55), -1px 0 0 rgba(20,39,92,.55)",
                          }}
                        >
                          {page.zero ? "零式" : page.special ? "その他" : page.label.replace("族", "")}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* ページめくり */}
                {!searching && !collection.isPending && !collection.isError && (
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => goPage(zukanPage - 1)}
                      disabled={zukanPage === 0}
                      className="menu-btn menu-white flex-1 px-3 py-3 text-sm"
                    >
                      ◀ 前のページ
                    </button>
                    <span className="font-pop note-outline text-sm whitespace-nowrap">
                      {zukanPage + 1} / {zukanPages.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => goPage(zukanPage + 1)}
                      disabled={zukanPage === zukanPages.length - 1}
                      className="menu-btn menu-white flex-1 px-3 py-3 text-sm"
                    >
                      次のページ ▶
                    </button>
                  </div>
                )}

                <div className="mt-4 grid grid-cols-4 gap-2">
                  {BADGES.map((badge) => {
                    const got = speciesCount >= badge.species;
                    return (
                      <div
                        key={badge.species}
                        className={`rounded-2xl px-2 py-3 text-center shadow-sm ${got ? "bg-[var(--yellow)] text-[#6b4e00]" : "bg-[var(--surface)] text-[var(--dim)] opacity-70"}`}
                      >
                        <div className="text-2xl" aria-hidden="true">{got ? "🏅" : "☆"}</div>
                        <div className="font-pop mt-1 text-xs leading-tight">{badge.label}</div>
                        <div className="mt-0.5 text-[10px] leading-tight">{got ? badge.note : `あと${badge.species - speciesCount}種`}</div>
                      </div>
                    );
                  })}
                </div>

                <p className="mt-5 text-center text-xs font-bold leading-relaxed text-purple-100">
                  メダルをタップすると辞典のページが開くよ。
                  <br />
                  持っている妖怪は出にくくなって、まだの妖怪が出やすくなるよ！
                </p>

                <div className="mt-5">
                  <ShareButtons text={zukanShareText} primaryLabel="友達に教える" tone="dark" />
                </div>

                <button
                  type="button"
                  onClick={() => setZukanOpen(false)}
                  className="font-pop mt-4 w-full py-2 text-sm text-purple-100 underline"
                >
                  辞典をとじる（表紙に戻る）
                </button>

                <div className="mt-2 text-center">
                  {confirmReset ? (
                    <div className="card-soft p-4">
                      <p className="text-sm">メダル図鑑の記録を全部消しますか？</p>
                      <div className="mt-3 flex justify-center gap-3">
                        <button
                          type="button"
                          onClick={() => reset.mutate()}
                          disabled={reset.isPending}
                          className="font-pop rounded-full bg-[var(--red)] px-5 py-2.5 text-white disabled:opacity-50"
                        >
                          消す
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmReset(false)}
                          className="font-pop rounded-full border-2 border-[var(--border)] px-5 py-2.5"
                        >
                          やめる
                        </button>
                      </div>
                      {reset.isError && (
                        <p className="mt-2 text-xs text-[var(--red)]">消去に失敗しました。もう一度試してください。</p>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmReset(true)}
                      className="font-pop py-2 text-xs text-purple-100 underline"
                    >
                      メダル図鑑をリセットする
                    </button>
                  )}
                </div>
              </section>
            )}
          </div>
        )}
        {/* ---------------- メダル詳細 ---------------- */}
        {selectedMedal && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center p-4 pb-safe sm:items-center"
            role="dialog"
            aria-modal="true"
            aria-label={selectedDiscovered ? `${selectedMedal.name}のメダル詳細` : "未登録メダルの詳細"}
          >
            <button
              type="button"
              aria-label="詳細を閉じる"
              onClick={() => setSelectedMedal(null)}
              className="absolute inset-0 bg-[#1e1b4b]/70 backdrop-blur-[2px]"
            />
            <div
              className="anim-page-next relative w-full max-w-sm overflow-hidden rounded-[14px_28px_28px_14px] border-4 py-5 pr-5 pl-8 text-center text-[#14275c] shadow-[inset_12px_0_20px_rgba(20,39,92,0.22),0_8px_0_#14275c,0_24px_48px_rgba(30,8,70,0.5)]"
              style={{
                borderColor: selectedTheme.deep,
                background: [
                  ...(selectedDiscovered && isSpecialMedal(selectedMedal) && selectedMedal.id !== "enma"
                    ? ["linear-gradient(115deg, rgba(255,138,122,0.35) 0%, rgba(255,213,74,0.35) 25%, rgba(126,231,168,0.35) 50%, rgba(103,232,249,0.35) 75%, rgba(201,156,255,0.35) 100%)"]
                    : []),
                  `radial-gradient(90% 55% at 50% 0%, ${hexToRgba(selectedTheme.light, 0.95)} 0%, ${hexToRgba(selectedTheme.light, 0)} 60%)`,
                  `linear-gradient(180deg, ${selectedTheme.color} 0%, ${selectedTheme.color} 30%, ${selectedTheme.light} 58%, #ffffff 88%)`,
                ].join(", "),
              }}
            >
              <span
                aria-hidden="true"
                className="absolute left-3 top-0 bottom-0 w-[5px] bg-gradient-to-b from-[#ffe9a8] via-[#d4a017] to-[#ffe9a8]"
              />
              <p className="relative z-10"><span className="font-pop inline-block rounded-full bg-[#14275c] px-3 py-0.5 text-[11px] tracking-[0.3em] text-white">妖怪大辞典</span></p>
              {isSpecialMedal(selectedMedal) && !selectedEnmaSecret && !selectedMedal.isJewel && (
                <span className="font-pop absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border-[3px] border-[#14275c] bg-gradient-to-r from-amber-300 to-yellow-400 px-3 py-0.5 text-xs text-[#5c3d00] shadow-[0_3px_0_#14275c]">
                  {selectedMedal.id === "enma"
                    ? "特別メダル"
                    : selectedMedal.id === "tsuchinokopanda"
                      ? "シークレットメダル"
                      : "レジェンドメダル"}
                </span>
              )}
              <div className="relative flex justify-center pt-1">
                <TribeRays theme={selectedTheme} className="left-1/2 top-1/2 h-60 w-60 -translate-x-1/2 -translate-y-1/2" />
                <YokaiMedal
                  yokai={selectedMedal}
                  discovered={selectedDiscovered}
                  className="relative h-36 w-36"
                />
              </div>
              <div className="relative mx-auto mt-3 w-fit max-w-full rounded-[22px] border-[3px] border-[#14275c] bg-white/95 px-5 py-2 shadow-[0_4px_0_rgba(20,39,92,0.85)]">
              <p className="font-pop text-[28px] leading-tight text-[#14275c]">
                {selectedDiscovered ? selectedMedal.name : "？？？"}
              </p>
              <p className="mt-0.5 text-xs font-bold text-[#33475c]">
                {selectedMedal.no !== null
                  ? `No.${String(selectedMedal.no).padStart(3, "0")}`
                  : selectedEnmaSecret
                    ? "？？？"
                    : selectedMedal.id === "enma"
                      ? "特別枠"
                      : watchTier >= 1
                        ? "零式の妖怪"
                        : "思い出枠"}
                {selectedDiscovered ? " の妖怪メダル" : " のメダル（未登録）"}
              </p>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <span
                  className="tribe-badge font-pop text-sm"
                  style={{
                    backgroundColor: selectedTheme.color,
                    color: selectedTheme.ink,
                    textShadow:
                      selectedTheme.ink === "#ffffff"
                        ? "0 1px 0 rgba(20,39,92,.8), 1px 0 0 rgba(20,39,92,.5), -1px 0 0 rgba(20,39,92,.5)"
                        : "0 1px 0 rgba(255,255,255,.55)",
                  }}
                >
                  {selectedSecret ? "？？？族" : selectedMedal.tribe}
                </span>
                <span className="rank-badge font-pop" aria-label={`ランク ${selectedSecret ? "不明" : selectedMedal.rank}`}>
                  {selectedSecret ? "？" : selectedMedal.rank}
                </span>
                <span className="font-pop rounded-full border-[3px] border-[#14275c] bg-white px-3 py-1 text-sm shadow-[0_3px_0_#14275c]">
                  {selectedEnmaSecret ? (
                    "？？？"
                  ) : (
                    <>
                      <Stars count={RARITY_STARS[selectedMedal.rarity]} /> {selectedMedal.rarity}
                    </>
                  )}
                </span>
              </div>
              {selectedDiscovered ? (
                <>
                  <div className="speech mt-4 px-4 py-3 text-left">
                    <p className="font-pop text-sm leading-relaxed">「{selectedMedal.comment}」</p>
                  </div>
                  <dl className="mt-5 grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-2xl border-[3px] border-[#14275c] bg-white px-2 py-2.5 shadow-[0_3px_0_#14275c]">
                      <dt className="text-[11px] font-bold text-[#5f7186]">好物</dt>
                      <dd className="font-pop mt-0.5 text-sm">{selectedMedal.favorite}</dd>
                    </div>
                    <div className="rounded-2xl border-[3px] border-[#14275c] bg-white px-2 py-2.5 shadow-[0_3px_0_#14275c]">
                      <dt className="text-[11px] font-bold text-[#5f7186]">撮影回数</dt>
                      <dd className="font-pop mt-0.5 text-sm">{selectedEntry?.count}回</dd>
                    </div>
                    <div className="rounded-2xl border-[3px] border-[#14275c] bg-white px-2 py-2.5 shadow-[0_3px_0_#14275c]">
                      <dt className="text-[11px] font-bold text-[#5f7186]">初めて</dt>
                      <dd className="font-pop mt-0.5 text-sm">
                        {selectedEntry ? formatDateShort(selectedEntry.firstSeen) : "-"}
                      </dd>
                    </div>
                  </dl>
                  {selectedEntry && selectedEntry.lastSeen !== selectedEntry.firstSeen && (
                    <p className="mt-2 text-xs font-bold text-[#5f74a3]">
                      最後に撮った日：{formatDateShort(selectedEntry.lastSeen)}
                    </p>
                  )}
                </>
              ) : selectedMedal.isLegend ? (
                <div className="relative mt-4">
                  <LegendSealScene opened={sealOpenedCount(selectedMedal.id)} muted={muted} />
                  <p className="font-pop mx-auto mt-3 w-fit max-w-full rounded-full bg-[#14275c] px-4 py-1 text-sm text-white">
                    🔒 レジェンド妖怪は封印されているよ
                  </p>
                  <div className="mt-2 flex items-center justify-center gap-2 rounded-2xl bg-white/90 px-3 py-2">
                    <SealLockProgress opened={sealOpenedCount(selectedMedal.id)} />
                    <span className="font-pop text-base text-[#14275c]">
                      {sealOpenedCount(selectedMedal.id)}/8
                    </span>
                  </div>
                  <p className="mx-auto mt-2 w-fit max-w-full rounded-2xl bg-white/90 px-4 py-2 text-sm font-bold leading-relaxed text-[#33475c]">
                    レンズでは出てこないよ。鍵が8つ全部開くと封印が解けて仲間になるよ！
                  </p>
                </div>
              ) : selectedMedal.isJewel ? (
                <div className="relative mt-4">
                  <p className="font-pop mx-auto w-fit max-w-full rounded-full bg-[#14275c] px-4 py-1 text-sm text-white">
                    💎 まだ出てこないよ
                  </p>
                  <p className="font-pop mx-auto mt-3 w-fit max-w-full rounded-2xl bg-white/90 px-4 py-3 text-base leading-relaxed text-[#33475c]">
                    次回のアップデートをお楽しみに！
                  </p>
                </div>
              ) : (
                <p className="font-pop mx-auto mt-4 w-fit max-w-full rounded-2xl bg-white/85 px-4 py-2 text-sm leading-relaxed text-[#33475c]">
                  {selectedEnmaSecret
                    ? "まだ持っていないメダルだよ。"
                    : selectedSecret
                      ? "ごく稀に現れる伝説の妖怪…レンズで撮れたら奇跡だよ！"
                      : "まだ持っていないメダル。レンズでこの妖怪を撮るとゲットできるよ！"}
                </p>
              )}
              <button
                type="button"
                onClick={() => setSelectedMedal(null)}
                className="menu-btn menu-cyan mt-5 px-6 py-3 text-base"
              >
                とじる
              </button>
            </div>
          </div>
        )}
        {/* ---------------- 初回案内（2回目以降は出さない） ---------------- */}
        {showWelcome && screen === "home" && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center p-4 pb-safe sm:items-center"
            role="dialog"
            aria-modal="true"
            aria-label="ふしぎなレンズのあそびかた"
          >
            <div className="absolute inset-0 bg-[#1e1b4b]/70 backdrop-blur-[2px]" aria-hidden="true" />
            <div className="anim-pop-in relative w-full max-w-sm rounded-[28px] border-4 border-[#14275c] bg-white px-5 pt-5 pb-5 shadow-[0_8px_0_#14275c,0_24px_48px_rgba(30,8,70,0.5)]">
              <p className="text-center">
                <SiteLogoPlate className="text-[clamp(24px,7.6vw,32px)]" />
              </p>
              <p className="font-pop mt-2 text-center text-sm text-[#14275c]">
                友達に取り憑いてる妖怪、見てみよう！
              </p>
              <div className="mt-4">
                <HowSteps />
              </div>
              <p className="mt-4 rounded-2xl bg-[#f4f8ff] px-3 py-2.5 text-center text-xs leading-relaxed text-[#33475c]">
                写真はこの端末の中だけで処理され、サーバーに保存されません。
              </p>
              <button
                type="button"
                onClick={dismissWelcome}
                className="menu-btn menu-red mt-4 px-6 py-3.5 text-lg"
              >
                <IconCamera />
                さっそく遊ぶ
              </button>
              <button
                type="button"
                onClick={dismissWelcome}
                className="font-pop mt-2 w-full py-2 text-sm text-[#5f74a3] underline"
              >
                スキップ
              </button>
            </div>
          </div>
        )}
        {/* ---------------- 封印解放ゲット演出（読み込み時に解けた時） ---------------- */}
        {legendGetQueue.length > 0 &&
          !showWelcome &&
          (screen === "home" || screen === "zukan") &&
          (() => {
            const legend = legendGetQueue[0] as Yokai;
            const isEnma = legend.id === "enma";
            return (
              <div
                className="fixed inset-0 z-50 flex items-end justify-center p-4 pb-safe sm:items-center"
                role="dialog"
                aria-modal="true"
                aria-label={
                  isEnma
                    ? "エンマ大王が仲間になった"
                    : `封印が解けて${legend.name}が仲間になった`
                }
              >
                <div className="absolute inset-0 bg-[#1e1b4b]/75 backdrop-blur-[2px]" aria-hidden="true" />
                <div className="anim-pop-in relative max-h-[92dvh] w-full max-w-sm overflow-y-auto rounded-[28px] border-4 border-amber-300 bg-gradient-to-b from-[#24104d] via-[#4c1d95] to-[#b45309] px-5 pt-5 pb-5 text-center text-white shadow-[0_8px_0_#14275c,0_0_44px_rgba(255,213,74,0.6)]">
                  <LightParticles legend />
                  {isEnma ? (
                    <>
                      <div className="relative flex justify-center">
                        <div className="anim-medal-get">
                          <YokaiMedal yokai={ENMA} className="h-28 w-28" />
                        </div>
                      </div>
                      <p className="font-pop relative mt-3 inline-block rounded-full bg-white px-4 py-1 text-lg text-[#14275c]">
                        👑 全223種コンプリート！
                      </p>
                      <p className="font-pop relative mt-2 text-xl">エンマ大王が仲間になった！</p>
                      <p className="font-pop relative mt-1 text-[#ffd94d]">
                        エンマ大王の妖怪メダルをゲット！
                      </p>
                    </>
                  ) : (
                    <>
                      <LegendSealScene
                        key={legend.id}
                        opened={8}
                        legend={legend}
                        animateNewest
                        muted={muted}
                        className="relative"
                      />
                      <p className="font-pop relative mt-3 inline-block rounded-full bg-white px-4 py-1 text-lg text-[#14275c]">
                        🔓 封印が解けた！
                      </p>
                      <p className="font-pop relative mt-2 text-xl">
                        レジェンド妖怪 {legend.name}が仲間になった！
                      </p>
                      <div className="relative mt-2 flex justify-center">
                        <div className="anim-medal-get">
                          <YokaiMedal yokai={legend} className="h-24 w-24" />
                        </div>
                      </div>
                      <p className="font-pop relative mt-1 text-[#ffd94d]">
                        {legend.name}の妖怪メダルをゲット！
                      </p>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setLegendGetQueue((q) => q.slice(1))}
                    className="btn-sun relative mt-4 px-6 py-3 text-base"
                  >
                    やった！
                  </button>
                </div>
              </div>
            );
          })()}
        {/* ---------------- 零式ゲット演出（既に223枚の人が開いた時） ---------------- */}
        {showZeroGet && screen === "home" && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center p-4 pb-safe sm:items-center"
            role="dialog"
            aria-modal="true"
            aria-label="妖怪ウォッチ零式をゲットした"
          >
            <div className="absolute inset-0 bg-[#0d1017]/80 backdrop-blur-[2px]" aria-hidden="true" />
            <div className="anim-pop-in relative w-full max-w-sm overflow-hidden rounded-[28px] border-4 border-cyan-300 bg-gradient-to-b from-[#0d1017] via-[#232733] to-[#0e4d8f] px-5 pt-6 pb-5 text-center text-white shadow-[0_8px_0_#0d1017,0_0_44px_rgba(56,214,245,0.6)]">
              <LightParticles legend />
              <p className="font-pop relative text-[26px] leading-snug">
                ⌚✨ 妖怪ウォッチ零式を
                <br />
                ゲットした！
              </p>
              <p className="relative mt-2 text-sm leading-relaxed font-bold text-cyan-100">
                全223種コンプリートのごほうび！
                <br />
                ウォッチが零式に変わって、今まで見えなかった妖怪が見えるようになったよ。
                大辞典に新しいページが増えたよ！
              </p>
              <button
                type="button"
                onClick={dismissZeroGet}
                className="btn-sun relative mt-4 px-6 py-3 text-base"
              >
                やった！
              </button>
              <button
                type="button"
                onClick={dismissZeroGet}
                className="font-pop relative mt-2 w-full py-2 text-sm text-cyan-100 underline"
              >
                とじる
              </button>
            </div>
          </div>
        )}
        {/* ---------------- 顔が映っていないときの案内 ---------------- */}
        {checkingFace && screen !== "camera" && (
          <p
            role="status"
            className="font-pop fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full border-[3px] border-[#14275c] bg-white px-4 py-2 text-sm whitespace-nowrap text-[#14275c] shadow-[0_4px_0_#14275c]"
          >
            顔を確認中…
          </p>
        )}
        {faceNotice && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center p-4 pb-safe sm:items-center"
            role="dialog"
            aria-modal="true"
            aria-label={
              faceNotice === "none"
                ? "顔が映ってません"
                : faceNotice === "small"
                  ? "顔が小さすぎます"
                  : faceNotice === "flat" || faceNotice === "still"
                    ? "本物の顔を撮ってね"
                    : "顔の確認ができませんでした"
            }
          >
            <div className="absolute inset-0 bg-[#1e1b4b]/70 backdrop-blur-[2px]" aria-hidden="true" />
            <div className="anim-pop-in relative w-full max-w-sm rounded-[28px] border-4 border-[#14275c] bg-white px-5 pt-5 pb-5 text-center shadow-[0_8px_0_#14275c,0_24px_48px_rgba(30,8,70,0.5)]">
              <p className="text-4xl" aria-hidden="true">👀</p>
              <p className="font-pop mt-2 text-xl text-[#14275c]">
                {faceNotice === "none"
                  ? "顔が映ってません"
                  : faceNotice === "small"
                    ? "顔が小さすぎるよ"
                    : faceNotice === "flat"
                      ? "本物の顔を撮ってね"
                      : "顔の確認ができませんでした"}
              </p>
              <p className="mt-2 text-sm leading-relaxed text-[#33475c]">
                {faceNotice === "none" ? (
                  <>
                    友達の顔を枠に入れて撮ってね。
                    <br />
                    顔がはっきり写ると妖怪が出てくるよ！
                  </>
                ) : faceNotice === "small" ? (
                  <>
                    もっと近づいて、顔を枠いっぱいに
                    <br />
                    入れて撮ってね。
                  </>
                ) : faceNotice === "flat" ? (
                  <>
                    イラストや画面・印刷物の顔には
                    <br />
                    妖怪は取り憑かないよ。
                    <br />
                    本物の友達の顔を撮ってね！
                  </>
                ) : faceNotice === "still" ? (
                  <>
                    顔の動きが確認できなかったよ。
                    <br />
                    画面や印刷物の顔には妖怪は取り憑かないよ。
                    <br />
                    本物の友達の顔を、少し動かしながら撮ってね！
                  </>
                ) : (
                  <>もう一度試してね。</>
                )}
              </p>
              <button
                type="button"
                onClick={() => {
                  setFaceNotice(null);
                  if (screen !== "camera") openLens();
                }}
                className="menu-btn menu-red mt-4 px-6 py-3.5 text-lg"
              >
                <IconCamera />
                撮り直す
              </button>
              <button
                type="button"
                onClick={() => {
                  setFaceNotice(null);
                  openFilePicker();
                }}
                className="menu-btn menu-white mt-3 px-6 py-3 text-base"
              >
                <IconImage />
                写真を選び直す
              </button>
              <button
                type="button"
                onClick={() => setFaceNotice(null)}
                className="font-pop mt-2 w-full py-2 text-sm text-[#5f74a3] underline"
              >
                とじる
              </button>
            </div>
          </div>
        )}
        <footer
          className={`relative z-10 px-2 pt-2 pb-8 text-center text-[11px] leading-relaxed ${
            "note-outline"
          }`}
        >
          <p className="font-bold">{SITE_FOOTER_NOTE}</p>
          <p className="mt-1">{SITE_CREDIT}</p>
        </footer>
      </main>
    </div>
  );
}
