// 顔検出＋「本物の顔か」判定（端末内のみ。写真・顔データの外部送信は
// 一切しない）。
//
// 本物の顔検出モデル（face-api.js 系 Tiny Face Detector＋顔ランドマーク、
// @vladmandic/face-api 同梱の重みをサイト内に同梱）で判定する。
// モデルで見つからない場合はブラウザ標準 FaceDetector API でも確認する
// （眼鏡・マスク・少し暗い顔の取りこぼし対策。iPhone Safari 等 API が
// 無い環境でもモデル判定が動く）。
//
// さらに、アニメ・イラスト・漫画の顔や、画面・印刷物を撮った顔を弾く
// ため、ランドマークの配置（目の大きさ・口の小ささ等）と顔まわりの
// 質感（平坦な塗り・色数の少なさ等）から「2次元らしさ」を、原寸に近い
// 顔クロップの周期模様（画面の画素グリッド・印刷の網点・RGB縞）と
// 写真全体の枠（画面の縁・ベゼル・紙の縁）・反射から「画面・印刷物を
// 撮ったらしさ」を採点し、強い証拠がそろったときだけ弾く。普通の顔写真
// （眼鏡・マスク・少し暗い）を誤って弾かないよう、しきい値は保守的に
// してある。
//
// カメラ撮影では加えて、シャッター後の短い時間に複数フレームの
// ランドマークを見て、まばたき・顔の向きの変化など平面のままでは
// 起きない動き（ライブネス）を確認する。動きが確認できなければ通さない。
// 判定はすべて端末内処理で、写真・顔データの外部送信は一切しない。
//
// モデル読み込みに失敗したら緩い判定で通さず、例外を投げて呼び出し側で
// 「顔の確認ができませんでした」と案内する。

import detectorWeightsUrl from "./assets/face/tiny_face_detector_model.bin" with { type: "file" };
import detectorManifest from "./assets/face/tiny_face_detector_model-weights_manifest.json";
import landmarkWeightsUrl from "./assets/face/face_landmark_68_tiny_model.bin" with { type: "file" };
import landmarkManifest from "./assets/face/face_landmark_68_tiny_model-weights_manifest.json";
import {
  FLAT_REJECT_SCORE,
  REPLAY_REJECT_SCORE,
  flatScoreFromSignals,
  frameSignalsFromPixels,
  landmarkSignalsFromPoints,
  livenessFromFrames,
  replayScoreFromSignals,
  replayTextureFromPixels,
  textureSignalsFromPixels,
  type LiveFrame,
  type LivenessResult,
} from "./faceSignals";

/** 検出した顔の位置（画像に対する相対座標 0〜1） */
export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type FaceCheckResult =
  | { status: "found"; box: FaceBox; score: number }
  | { status: "small"; box: FaceBox }
  | { status: "flat"; box: FaceBox }
  | { status: "none" };

export class FaceCheckError extends Error {
  constructor(message = "face check failed") {
    super(message);
    this.name = "FaceCheckError";
  }
}

/** 判定対象（写真・カメラのフレーム）。どちらも端末内だけで処理する */
export type FaceSource = HTMLImageElement | HTMLCanvasElement;

function sourceSize(source: FaceSource): { width: number; height: number } {
  if (source instanceof HTMLCanvasElement) {
    return { width: source.width || 1, height: source.height || 1 };
  }
  return { width: source.naturalWidth || 1, height: source.naturalHeight || 1 };
}

/** これより小さい顔は「顔を枠に入れてね」案内にする（相対サイズ） */
const MIN_FACE_RATIO = 0.08;
/** モデル判定のしきい値。眼鏡・マスク・少し暗い・横向き気味でも通る範囲 */
const SCORE_THRESHOLD = 0.4;
const CHECK_TIMEOUT_MS = 30_000;

type FaceApi = typeof import("@vladmandic/face-api");

let modelPromise: Promise<FaceApi> | null = null;

async function loadWeights(
  faceapi: FaceApi,
  url: string,
  manifest: { weights: unknown }[],
): Promise<ReturnType<typeof faceapi.tf.io.decodeWeights>> {
  const res = await fetch(url);
  if (!res.ok) throw new FaceCheckError("face model fetch failed");
  const weights = manifest[0]?.weights;
  if (!weights) throw new FaceCheckError("face model manifest invalid");
  const buffer = await res.arrayBuffer();
  return faceapi.tf.io.decodeWeights(
    buffer,
    weights as Parameters<typeof faceapi.tf.io.decodeWeights>[1],
  );
}

async function loadModel(): Promise<FaceApi> {
  const faceapi = await import("@vladmandic/face-api");
  if (!faceapi.nets.tinyFaceDetector.isLoaded) {
    faceapi.nets.tinyFaceDetector.loadFromWeightMap(
      await loadWeights(faceapi, detectorWeightsUrl, detectorManifest),
    );
  }
  if (!faceapi.nets.faceLandmark68TinyNet.isLoaded) {
    faceapi.nets.faceLandmark68TinyNet.loadFromWeightMap(
      await loadWeights(faceapi, landmarkWeightsUrl, landmarkManifest),
    );
  }
  // 初回推論のシェーダーコンパイル等を先に済ませ、シャッター後の
  // 待ち時間を短くする（失敗しても本判定で改めて試す）
  try {
    const warm = document.createElement("canvas");
    warm.width = 96;
    warm.height = 128;
    await faceapi
      .detectAllFaces(
        warm,
        new faceapi.TinyFaceDetectorOptions({
          inputSize: 416,
          scoreThreshold: 0.3,
        }),
      )
      .withFaceLandmarks(true);
  } catch {
    // ウォームアップ失敗は無視
  }
  return faceapi;
}

function ensureModel(): Promise<FaceApi> {
  if (!modelPromise) {
    modelPromise = loadModel().catch((error: unknown) => {
      // 次回また読み込みを試せるようにする
      modelPromise = null;
      throw error;
    });
  }
  return modelPromise;
}

/** カメラ画面に入った時・写真選択を押した時に先読みしておく */
export function preloadFaceModel(): void {
  void ensureModel().catch(() => undefined);
}

interface NativeFaceDetectorLike {
  detect: (
    source: CanvasImageSource,
  ) => Promise<{ boundingBox: { x: number; y: number; width: number; height: number } }[]>;
}
type NativeFaceDetectorCtor = new (options?: {
  fastMode?: boolean;
  maxDetectedFaces?: number;
}) => NativeFaceDetectorLike;

/** ブラウザ標準 FaceDetector。使えない／失敗したら null */
async function nativeDetect(img: FaceSource): Promise<FaceBox[] | null> {
  const Impl = (window as unknown as { FaceDetector?: NativeFaceDetectorCtor })
    .FaceDetector;
  if (!Impl) return null;
  try {
    const faces = await new Impl({ fastMode: false, maxDetectedFaces: 5 }).detect(img);
    const { width: w, height: h } = sourceSize(img);
    return faces.map((f) => ({
      x: f.boundingBox.x / w,
      y: f.boundingBox.y / h,
      width: f.boundingBox.width / w,
      height: f.boundingBox.height / h,
    }));
  } catch {
    return null;
  }
}

interface DetectedFace {
  box: FaceBox;
  score: number;
  /** ランドマーク68点（相対座標）。標準API経由では取れない */
  landmarks: { x: number; y: number }[] | null;
}

/**
 * 顔検出モデルで顔を探す。顔の大きさで得意な入力サイズが違うため、
 * 標準（416）→ 大きく写った顔・暗い顔（256）→ 小さい顔（512）→
 * マスク顔の救済（320・低しきい値）の順に
 * 試し、最初に見つかった段階の結果を使う。
 */
async function modelDetect(
  img: FaceSource,
  configs: { inputSize: number; scoreThreshold: number }[] = [
    { inputSize: 416, scoreThreshold: 0.3 },
    { inputSize: 256, scoreThreshold: 0.3 },
    { inputSize: 512, scoreThreshold: SCORE_THRESHOLD },
    // マスクで口元が隠れた顔の救済（低しきい値・最後の手段）
    { inputSize: 320, scoreThreshold: 0.2 },
  ],
): Promise<DetectedFace[]> {
  const faceapi = await ensureModel();
  const { width: w, height: h } = sourceSize(img);
  for (const cfg of configs) {
    const results = await faceapi
      .detectAllFaces(img, new faceapi.TinyFaceDetectorOptions(cfg))
      .withFaceLandmarks(true);
    if (results.length > 0) {
      return results.map((r) => ({
        box: {
          x: r.detection.box.x / w,
          y: r.detection.box.y / h,
          width: r.detection.box.width / w,
          height: r.detection.box.height / h,
        },
        score: r.detection.score,
        landmarks: r.landmarks.positions.map((pt) => ({
          x: pt.x / w,
          y: pt.y / h,
        })),
      }));
    }
  }
  return [];
}

/* ------------------------------------------------------------------ */
/* 「本物の顔か」判定：ランドマーク配置＋質感から2次元らしさを採点     */
/* ------------------------------------------------------------------ */

function cropPixels(
  img: FaceSource,
  box: FaceBox,
  size: number,
): ImageData | null {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const { width: w, height: h } = sourceSize(img);
  // 顔枠を少し広げて切り取る
  const expand = 1.18;
  const bw = box.width * w * expand;
  const bh = box.height * h * expand;
  const cx = (box.x + box.width / 2) * w;
  const cy = (box.y + box.height / 2) * h;
  ctx.drawImage(img, cx - bw / 2, cy - bh / 2, bw, bh, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size);
}

/** 写真全体を縮小して枠・ベゼルの信号を見るためのピクセル */
function framePixels(
  img: FaceSource,
): { data: Uint8ClampedArray; width: number; height: number } | null {
  const { width: w, height: h } = sourceSize(img);
  const scale = Math.min(1, 480 / Math.max(w, h));
  const width = Math.max(Math.round(w * scale), 2);
  const height = Math.max(Math.round(h * scale), 2);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, width, height);
  return { data: ctx.getImageData(0, 0, width, height).data, width, height };
}

/**
 * 「2次元らしさ」と「画面・印刷物を撮ったらしさ」を採点する。
 * 周期模様は縮小で消えるため、顔クロップは原寸に近い大きさで見る。
 */
function analyzeFace(
  img: FaceSource,
  face: DetectedFace,
): { flatScore: number; replayScore: number } {
  const data = cropPixels(img, face.box, 256);
  const flat = flatScoreFromSignals(
    face.score,
    data ? textureSignalsFromPixels(data.data, 256) : null,
    face.landmarks ? landmarkSignalsFromPoints(face.landmarks, face.box) : null,
    face.box.width,
  );
  const { width: imgW } = sourceSize(img);
  const faceWidthPx = face.box.width * imgW;
  const nativeSize = Math.min(
    512,
    Math.max(160, Math.round(faceWidthPx * 1.18)),
  );
  const native = cropPixels(img, face.box, nativeSize);
  const frame = framePixels(img);
  const replay = replayScoreFromSignals(
    native ? replayTextureFromPixels(native.data, nativeSize) : null,
    frame
      ? frameSignalsFromPixels(frame.data, frame.width, frame.height, face.box)
      : null,
    faceWidthPx,
  );
  return { flatScore: flat.flatScore, replayScore: replay.replayScore };
}

function classify(img: FaceSource, faces: DetectedFace[]): FaceCheckResult {
  const largest = faces.reduce<DetectedFace | null>(
    (best, f) =>
      !best || f.box.width * f.box.height > best.box.width * best.box.height
        ? f
        : best,
    null,
  );
  if (!largest) return { status: "none" };
  if (largest.box.width < MIN_FACE_RATIO || largest.box.height < MIN_FACE_RATIO) {
    return { status: "small", box: largest.box };
  }
  const { flatScore, replayScore } = analyzeFace(img, largest);
  if (flatScore >= FLAT_REJECT_SCORE || replayScore >= REPLAY_REJECT_SCORE) {
    return { status: "flat", box: largest.box };
  }
  return { status: "found", box: largest.box, score: largest.score };
}

async function detectFaceInner(img: FaceSource): Promise<FaceCheckResult> {
  const faces = await modelDetect(img);
  if (faces.length > 0) return classify(img, faces);
  // モデルで見つからない顔（マスク・暗い等）は標準APIでも確認する。
  // 標準APIで見つかった場合も2次元判定は同じく行う
  const native = await nativeDetect(img);
  if (native && native.length > 0) {
    return classify(
      img,
      native.map((box) => ({ box, score: 0.85, landmarks: null })),
    );
  }
  return { status: "none" };
}

/**
 * 写真に本物の人の顔が映っているか。判定はすべて端末内（外部送信なし）。
 * モデル読み込み等に失敗したら FaceCheckError を投げる（通さない）。
 */
export async function detectFace(img: FaceSource): Promise<FaceCheckResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      detectFaceInner(img),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new FaceCheckError("face check timed out")),
          CHECK_TIMEOUT_MS,
        );
      }),
    ]);
  } catch (error) {
    if (error instanceof FaceCheckError) throw error;
    throw new FaceCheckError(
      error instanceof Error ? error.message : "face check failed",
    );
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* ライブネス：カメラ撮影時の動き確認                                  */
/* ------------------------------------------------------------------ */

export type LivenessCheckResult =
  | { status: "alive"; result: LivenessResult }
  | { status: "still"; result: LivenessResult }
  | { status: "cancelled" };

const LIVENESS_WINDOW_MS = 3600;
const LIVENESS_SAMPLE_MS = 220;

/**
 * シャッター後の短い時間、カメラ映像の複数フレームで顔ランドマークの
 * 動きを見る。まばたき・顔の向きの変化など、平面（画面・印刷物）を
 * 動かすだけでは起きない非剛体な変化が確認できたら "alive"。
 * 確認できないまま時間切れになったら "still"（通さない）。
 * フレームは端末内だけで処理し、保存も送信もしない。
 */
export async function checkLiveness(
  video: HTMLVideoElement,
  isCancelled: () => boolean,
): Promise<LivenessCheckResult> {
  const startedAt = performance.now();
  const frames: LiveFrame[] = [];
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new FaceCheckError("liveness canvas unavailable");
  try {
    for (;;) {
      if (isCancelled()) return { status: "cancelled" };
      const elapsed = performance.now() - startedAt;
      if (elapsed > LIVENESS_WINDOW_MS) break;
      if (video.videoWidth > 0 && video.readyState >= 2) {
        const scale = Math.min(1, 640 / video.videoWidth);
        canvas.width = Math.max(Math.round(video.videoWidth * scale), 2);
        canvas.height = Math.max(Math.round(video.videoHeight * scale), 2);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        // 速さ優先で1段階だけ。見つからなければ次のフレームで再試行する
        const faces = await modelDetect(canvas, [
          { inputSize: 416, scoreThreshold: 0.3 },
        ]);
        const largest = faces
          .filter((f) => f.landmarks !== null)
          .reduce<DetectedFace | null>(
            (best, f) =>
              !best ||
              f.box.width * f.box.height > best.box.width * best.box.height
                ? f
                : best,
            null,
          );
        if (largest?.landmarks) {
          frames.push({
            t: performance.now() - startedAt,
            box: largest.box,
            landmarks: largest.landmarks,
            score: largest.score,
          });
          const result = livenessFromFrames(frames);
          if (result.alive) return { status: "alive", result };
        }
      }
      const wait = LIVENESS_SAMPLE_MS - (performance.now() - startedAt - elapsed);
      if (wait > 0) {
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  } catch (error) {
    if (error instanceof FaceCheckError) throw error;
    throw new FaceCheckError(
      error instanceof Error ? error.message : "liveness check failed",
    );
  }
  if (isCancelled()) return { status: "cancelled" };
  return { status: "still", result: livenessFromFrames(frames) };
}
