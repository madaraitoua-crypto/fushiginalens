declare module "*.css";

/** `with { type: "file" }` で取り込む同梱アセット（顔検出モデル等）のURL */
declare module "*.bin" {
  const src: string;
  export default src;
}

/**
 * 同梱画像アセットのURL（許可証確認後に妖怪・ロゴ画像を
 * client/src/assets/ に置いて import するとき用）
 */
declare module "*.png" {
  const src: string;
  export default src;
}
declare module "*.jpg" {
  const src: string;
  export default src;
}
declare module "*.jpeg" {
  const src: string;
  export default src;
}
declare module "*.webp" {
  const src: string;
  export default src;
}
declare module "*.gif" {
  const src: string;
  export default src;
}
declare module "*.svg" {
  const src: string;
  export default src;
}
