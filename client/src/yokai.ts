// 妖怪ロスター：初代『妖怪ウォッチ1』の223体＋エンマ大王（特別枠）
//
// データ出典（事実データのみ：図鑑番号・名前・種族・ランク・好物）:
// - https://www.mtwildwood.net/ja/yw1/yokai （種族・ランク）
// - https://oshikatsu-techo.com/games/youkai-watch-series/works/youkai-watch/characters （名前・好物）
// 画像・説明文はコピーしていない。コメントは自作テンプレート生成。
//
// ★ 画像の差し替えはここだけ ★
// 許可証を確認したら、下の YOKAI_IMAGE_URLS に妖怪IDごとの画像URL
// （または client/src/assets/ に置いて import したアセットのパス）を
// 入れるだけで、結果画面・大辞典メダル・メダル詳細・メダルゲット演出・
// 保存画像のすべてに反映されます。対象は全244体（初代223体＋零式の
// 追加20体＋シークレット枠エンマ大王）。未登録・読み込み失敗のあいだは
// 種族カラーのシルエット表示にフォールバックします。
// 許可証の確認前なので、今は空（公式画像は埋め込んでいません）。
export const YOKAI_IMAGE_URLS: Readonly<Record<string, string>> = {
  // 例（許可証確認後にここへ追加）:
  // jibanyan: jibanyanImage,
  // y005: "...",
  // enma: "...",
};

/** その妖怪の差し替え画像URL（未設定なら null＝シルエット表示） */
export function yokaiImageUrl(yokai: Pick<Yokai, "id">): string | null {
  return YOKAI_IMAGE_URLS[yokai.id] ?? null;
}

export type Rarity = "ノーマル" | "レア" | "スーパーレア" | "超レア" | "激レア" | "レジェンド";
export type Rank = "E" | "D" | "C" | "B" | "A" | "S";

export interface Yokai {
  /** 既存19体のうち223体に含まれるものは旧IDを維持し、図鑑記録を引き継ぐ */
  id: string;
  /** 図鑑番号（特別枠・思い出枠は null） */
  no: number | null;
  name: string;
  tribe: string;
  color: string;
  rank: Rank;
  rarity: Rarity;
  favorite: string;
  weight: number;
  comment: string;
  silhouette: string;
  /** レジェンド妖怪（No.214〜218） */
  isLegend?: boolean;
  /**
   * 見えるようになるウォッチ段階（0=初代223体、1=零式の追加妖怪）。
   * 将来の段階追加はこの値と追加プールを増やすだけで拡張できる。
   */
  watchTier?: number;
}

/**
 * 種族テーマ（本家寄りの色分け。バンダイ公式「妖怪大辞典」の
 * 種族カラー背景の見た目を参考に、色だけ自前で割り当て。画像は不使用）
 * color=種族カラー / deep=濃い色（グラデーション下部・縁）/
 * light=淡い色（光・ハイライト）/ ink=color の上に載せる文字色
 */
export interface TribeTheme {
  color: string;
  deep: string;
  light: string;
  ink: string;
}

export const TRIBE_THEMES: Record<string, TribeTheme> = {
  "イサマシ族": { color: "#e6392b", deep: "#9e1b12", light: "#ffb3a7", ink: "#ffffff" },
  "フシギ族": { color: "#f5c400", deep: "#a87400", light: "#fff0a6", ink: "#4d3600" },
  "ゴーケツ族": { color: "#f07d12", deep: "#b45309", light: "#ffd2a1", ink: "#4a2400" },
  "プリチー族": { color: "#ff5f9e", deep: "#c2185b", light: "#ffc2d9", ink: "#5c1030" },
  "ポカポカ族": { color: "#35b558", deep: "#1e7d3c", light: "#b7ecc6", ink: "#0b3d1e" },
  "ウスラカゲ族": { color: "#2f6fd6", deep: "#1d4e9e", light: "#bcd6ff", ink: "#ffffff" },
  "ブキミー族": { color: "#7b3fd4", deep: "#4c1d95", light: "#ddc8ff", ink: "#ffffff" },
  "ニョロロン族": { color: "#19b8d6", deep: "#0e7c99", light: "#b8f1fb", ink: "#063f4d" },
  "エンマ族": { color: "#d4a017", deep: "#171321", light: "#ffe9a8", ink: "#171321" },
};

export const TRIBE_COLORS: Record<string, string> = Object.fromEntries(
  Object.entries(TRIBE_THEMES).map(([tribe, theme]) => [tribe, theme.color]),
);

/** ランク別の出現の重み（高いランクほど出にくい） */
export const RANK_WEIGHT: Record<Rank, number> = { E: 100, D: 70, C: 45, B: 25, A: 12, S: 5 };

const RANK_RARITY: Record<Rank, Rarity> = {
  E: "ノーマル",
  D: "ノーマル",
  C: "レア",
  B: "スーパーレア",
  A: "超レア",
  S: "激レア",
};

const CAT = "M22 40 L15 13 L39 27 Q50 21 61 27 L85 13 L78 40 Q87 53 83 69 Q77 89 50 89 Q23 89 17 69 Q13 53 22 40 Z";
const GHOST = "M50 10 Q57 18 68 21 Q82 26 81 48 Q81 63 75 78 L64 67 L54 80 L45 67 L35 80 L26 69 Q19 60 20 46 Q21 24 38 18 Q46 15 50 10 Z";
const DOG = "M33 24 Q16 20 13 42 Q11 62 24 70 Q20 84 36 88 L64 88 Q80 84 76 70 Q89 62 87 42 Q84 20 67 24 Q58 15 50 15 Q42 15 33 24 Z";
const BAT = "M42 30 L36 12 L48 22 Q50 21 52 22 L64 12 L58 30 Q72 18 93 24 Q85 36 91 50 Q79 47 75 60 Q65 53 59 64 L53 55 L50 64 L47 55 L41 64 Q35 53 25 60 Q21 47 9 50 Q15 36 7 24 Q28 18 42 30 Z";
const RABBIT = "M37 42 Q27 8 37 4 Q47 1 47 40 Q50 38 53 40 Q53 1 63 4 Q73 8 63 42 Q80 50 79 70 Q78 90 50 90 Q22 90 21 70 Q20 50 37 42 Z";
const HELMET_CAT = "M14 22 Q30 30 38 38 L34 24 Q50 16 66 24 L62 38 Q70 30 86 22 Q78 44 76 52 Q85 64 80 76 Q72 90 50 90 Q28 90 20 76 Q15 64 24 52 Q22 44 14 22 Z";
const ROBOT = "M28 30 L18 6 L44 20 L56 20 L82 6 L72 30 Q86 34 86 48 L86 68 Q86 82 72 82 L28 82 Q14 82 14 68 L14 48 Q14 34 28 30 Z M6 48 L14 48 L14 64 L6 64 Z M86 48 L94 48 L94 64 L86 64 Z";
const FLAME_CAT = "M50 4 Q58 14 54 24 Q64 18 66 28 L84 14 L78 40 Q87 53 83 69 Q77 89 50 89 Q23 89 17 69 Q13 53 22 40 L16 14 L34 28 Q36 16 44 22 Q42 10 50 4 Z";
const PRINCESS = "M50 8 Q72 8 76 32 Q84 58 80 92 L64 92 Q68 66 62 52 Q50 60 38 52 Q32 66 36 92 L20 92 Q16 58 24 32 Q28 8 50 8 Z";
const FOX = "M50 92 Q30 84 16 88 Q24 70 14 58 Q28 58 30 44 L22 16 L42 30 Q50 26 58 30 L78 16 L70 44 Q72 58 86 58 Q76 70 84 88 Q70 84 50 92 Z";
const DRAGON = "M30 34 Q16 26 12 8 Q28 12 36 24 Q40 12 50 10 Q60 12 64 24 Q72 12 88 8 Q84 26 70 34 Q82 46 78 66 Q73 88 50 88 Q27 88 22 66 Q18 46 30 34 Z";
const KING = "M26 34 L20 10 L38 24 L50 6 L62 24 L80 10 L74 34 Q86 46 82 66 Q77 89 50 89 Q23 89 18 66 Q14 46 26 34 Z";
const KASA_KID = "M50 8 Q88 10 94 38 Q70 30 50 30 Q30 30 6 38 Q12 10 50 8 Z M34 34 Q50 28 66 34 L68 58 Q66 74 58 78 L60 92 L40 92 L42 78 Q34 74 32 58 Z M14 92 L26 34 L31 36 L22 92 Z";
const TOPKNOT_KID = "M52 4 Q64 8 60 20 Q74 16 78 28 Q64 24 50 24 Q36 24 22 28 Q26 16 40 20 Q38 8 52 4 Z M30 30 Q50 22 70 30 Q76 52 68 66 L64 92 L36 92 L32 66 Q24 52 30 30 Z";
const FEATHER_KID = "M54 2 Q66 14 58 26 Q72 22 78 32 Q64 28 50 28 Q36 28 22 32 Q28 22 42 26 Q42 12 54 2 Z M30 34 Q50 26 70 34 Q76 56 68 70 L64 94 L36 94 L32 70 Q24 56 30 34 Z M84 30 L90 36 L66 66 L61 60 Z";
const LAZY_SWORD = "M18 22 L62 14 L66 34 L24 42 Z M60 16 Q92 8 94 34 Q94 56 76 66 Q88 48 74 40 Q62 34 58 28 Z M28 40 L58 34 L60 78 Q46 88 30 82 Z M24 84 L44 82 L42 94 L20 94 Z";
const PANDA_SNAKE = "M28 29 Q13 30 15 15 Q17 1 32 7 Q39 3 50 3 Q61 3 68 7 Q83 1 85 15 Q87 30 72 29 Q84 39 82 56 Q80 71 65 76 Q79 77 81 86 Q83 97 68 95 Q50 93 34 89 Q15 85 17 72 Q19 61 34 64 Q20 58 18 44 Q16 34 28 29 Z";
const ROUND = "M50 8 Q82 8 86 42 Q89 72 68 86 Q50 95 32 86 Q11 72 14 42 Q18 8 50 8 Z";
const LEAF = "M50 4 Q86 22 84 56 Q82 88 50 94 Q18 88 16 56 Q14 22 50 4 Z M50 94 L50 30 L56 30 L56 94 Z";
const SNAKE = "M30 90 Q18 70 34 58 Q58 42 44 30 Q34 20 50 12 Q70 4 78 20 Q84 34 68 40 Q84 48 78 66 Q72 88 50 92 Q38 94 30 90 Z";

const TRIBE_SILHOUETTE: Record<string, string> = {
  "イサマシ族": HELMET_CAT,
  "フシギ族": GHOST,
  "ゴーケツ族": ROUND,
  "プリチー族": CAT,
  "ポカポカ族": LEAF,
  "ウスラカゲ族": BAT,
  "ブキミー族": PRINCESS,
  "ニョロロン族": SNAKE,
  "エンマ族": KING,
};

/** 既存IDの維持（図鑑記録を引き継ぐ）: 図鑑番号 -> 旧ID */
const LEGACY_ID_BY_NO: Record<number, string> = {
  1: "buyoujinbou",
  2: "garaakinbou",
  3: "sakigakenosuke",
  4: "daraketou",
  55: "kyuubi",
  80: "robonyan",
  93: "jibanyan",
  99: "komasan",
  101: "komajiro",
  109: "fubukihime",
  147: "hikikoumori",
  191: "tsuchinokopanda",
  212: "orochi",
  214: "bushinyan",
};

const CUSTOM: Record<string, { comment: string; silhouette?: string; color?: string }> = {
  jibanyan: { comment: "交差点で今日も誰かを待ってるニャン。チョコバーちょうだいニャン！", silhouette: CAT },
  komasan: { comment: "もんげー！都会はすごいズラ！ソフトクリームがうまいズラ！", silhouette: DOG },
  komajiro: { comment: "兄ちゃん、ボクも都会にだいぶ慣れてきたズラ！", silhouette: DOG },
  hikikoumori: { comment: "外は怖いよぉ…今日は部屋でゆっくりしようよぉ…", silhouette: BAT },
  bushinyan: { comment: "それがし、主君のためにこの刀を振るうでござる！", silhouette: HELMET_CAT },
  robonyan: { comment: "チョコバー製造機能、正常に稼働中ニャン。ピピピッ！", silhouette: ROBOT },
  fubukihime: { comment: "あら、凍らせちゃった。ごめんなさい♪ でも楽しかったわ♪", silhouette: PRINCESS },
  kyuubi: { comment: "ふっ…美しさは罪だね。今日のキミは一段と輝いてるよ。", silhouette: FOX },
  orochi: { comment: "龍の力、見せてやろう。…ふん、悪くない憑き心地だ。", silhouette: DRAGON },
  buyoujinbou: { comment: "鍵かけ忘れてない？不用心になってるよ！戸締まりチェックだ！", silhouette: KASA_KID },
  garaakinbou: { comment: "守りががら空き！油断大敵だぞ！しっかり構えろ！", silhouette: TOPKNOT_KID },
  sakigakenosuke: { comment: "一番乗りだ！先走りすぎ注意！でもその勢い、悪くない！", silhouette: FEATHER_KID },
  daraketou: { comment: "やる気が出ないのはこいつのせい。だら〜んと休憩しちゃう…", silhouette: LAZY_SWORD },
  tsuchinokopanda: {
    comment: "パンダ…？ツチノコ…？正体不明の伝説がキミに取り憑いてる！見た人には幸運が舞い込むらしいよ！",
    silhouette: PANDA_SNAKE,
    color: "#d4a017",
  },
};

const TRIBE_COMMENT: Record<string, string[]> = {
  "イサマシ族": ["勇ましい気配がする！今日は思い切って行こう！", "戦う気まんまん！やる気がみなぎってるぞ！"],
  "フシギ族": ["なんだか不思議なことが起こりそうな予感…！", "ふしぎな力に包まれてる。直感を信じてみて！"],
  "ゴーケツ族": ["どっしり構えてる！今日は頼れる存在だね！", "力強さがあふれてる！守りもバッチリ！"],
  "プリチー族": ["かわいさ全開！周りがほっこりしてるよ！", "愛されオーラが出てる！今日は人気者かも！"],
  "ポカポカ族": ["ほんわか温かい気持ちになれる日だよ♪", "優しさが広がってる。誰かを助けてあげてね！"],
  "ウスラカゲ族": ["ちょっと影が濃い…？無理せず休んでね。", "いたずらな気配…気をつけて！"],
  "ブキミー族": ["ぞくっとする気配…でも悪い感じじゃないかも？", "不気味だけど、なんだか目が離せない…！"],
  "ニョロロン族": ["つるっとすり抜ける運の良さ！今日はついてる！", "のらりくらり、でも確実に進んでるよ！"],
};

// 番号|名前|種族|ランク|好物 （No.214〜218はレジェンド妖怪、219〜223は宝石ニャン）
const RAW = `1|ぶようじん坊|イサマシ|E|おにぎり
2|がらあきん坊|イサマシ|C|おにぎり
3|さきがけの助|イサマシ|B|おにぎり
4|ダラケ刀|イサマシ|E|ジュース
5|ザンバラ刀|イサマシ|C|ジュース
6|ダララだんびら|イサマシ|B|ジュース
7|ちからモチ|イサマシ|D|おにぎり
8|やきモチ|イサマシ|D|おにぎり
9|カブトさん|イサマシ|D|野菜
10|ゲンマ将軍|イサマシ|A|野菜
11|黄泉ゲンスイ|イサマシ|S|野菜
12|メラメライオン|イサマシ|C|肉
13|グラグライオン|イサマシ|B|肉
14|轟獅子|イサマシ|A|肉
15|しょうブシ|イサマシ|C|魚介
16|まさむね|イサマシ|A|魚介
17|むらまさ|イサマシ|A|魚介
18|くさなぎ|イサマシ|S|魚介
19|ベンケイ|イサマシ|B|中華
20|からくりベンケイ|イサマシ|B|中華
21|やまと|イサマシ|B|おにぎり
22|カブキ猿|イサマシ|A|おにぎり
23|クワノ武士|イサマシ|B|野菜
24|クワガ大将|イサマシ|S|野菜
25|オオクワノ神|イサマシ|S|野菜
26|くしゃ武者|イサマシ|S|肉
27|なまはげ|イサマシ|S|肉
28|ズルズルづる|フシギ|E|魚介
29|かぜカモ|フシギ|D|魚介
30|わすれん帽|フシギ|E|駄菓子
31|ばか頭巾|フシギ|E|駄菓子
32|つづかな僧|フシギ|E|ハンバーガー
33|やめたい師|フシギ|C|ハンバーガー
34|もうせん和尚|フシギ|C|ハンバーガー
35|わらえ姉|フシギ|D|ハンバーガー
36|青くちびる|フシギ|C|ハンバーガー
37|バクロ婆|フシギ|D|ラーメン
38|ババァーン|フシギ|B|ラーメン
39|ドクロ婆|フシギ|C|ラーメン
40|モテモ天|フシギ|D|パン
41|モテマクール|フシギ|A|パン
42|モテヌス|フシギ|A|パン
43|でんぱく小僧|フシギ|D|おにぎり
44|でんじん|フシギ|A|おにぎり
45|はつでんしん|フシギ|S|おにぎり
46|うんがい鏡|フシギ|C|中華
47|ヤミ鏡|フシギ|A|中華
48|まぼ老師|フシギ|C|中華
49|かげ老師|フシギ|C|中華
50|ほう老師|フシギ|B|中華
51|さとりちゃん|フシギ|B|野菜
52|よつめ|フシギ|B|野菜
53|天狗|フシギ|S|駄菓子
54|ほむら天狗|フシギ|S|駄菓子
55|キュウビ|フシギ|S|魚介
56|犬神|フシギ|S|魚介
57|だるだるま|ゴーケツ|E|パン
58|だるまっちょ|ゴーケツ|B|パン
59|ゴリだるま|ゴーケツ|B|パン
60|ムリカベ|ゴーケツ|E|ラーメン
61|むりだ城|ゴーケツ|A|ラーメン
62|シロカベ|ゴーケツ|A|ラーメン
63|ヨロイさん|ゴーケツ|D|野菜
64|モレゾウ|ゴーケツ|C|おにぎり
65|プルファント|ゴーケツ|C|おにぎり
66|トオセンボン|ゴーケツ|D|牛乳
67|くろがねセンボン|ゴーケツ|D|牛乳
68|ふじのやま|ゴーケツ|C|おにぎり
69|さくらのじま|ゴーケツ|B|おにぎり
70|グレるりん|ゴーケツ|E|ラーメン
71|ゴクドー|ゴーケツ|B|ラーメン
72|アニ鬼|ゴーケツ|A|ラーメン
73|武者かぶと|ゴーケツ|B|野菜
74|かぶと無双|ゴーケツ|S|野菜
75|オオツノノ神|ゴーケツ|S|野菜
76|ドウカク|ゴーケツ|C|牛乳
77|ギンカク|ゴーケツ|B|牛乳
78|キンカク|ゴーケツ|A|牛乳
79|プラチナカク|ゴーケツ|S|牛乳
80|ロボニャン|ゴーケツ|A|魚介
81|ゴルニャン|ゴーケツ|S|魚介
82|だいだらぼっち|ゴーケツ|S|野菜
83|うみぼうず|ゴーケツ|S|野菜
84|しゃれこ婦人|プリチー|E|ハンバーガー
85|カラカラさん|プリチー|C|ハンバーガー
86|ほね美人|プリチー|B|ハンバーガー
87|セミまる|プリチー|E|ジュース
88|カゲまる|プリチー|C|ジュース
89|ヒグラシまる|プリチー|B|ジュース
90|さむガリ|プリチー|E|ラーメン
91|ガリ王子|プリチー|S|ラーメン
92|あつガルル|プリチー|S|ラーメン
93|ジバニャン|プリチー|D|魚介
94|トゲニャン|プリチー|B|魚介
95|ワルニャン|プリチー|B|魚介
96|ノガッパ|プリチー|D|野菜
97|たびガッパ|プリチー|A|野菜
98|なみガッパ|プリチー|A|野菜
99|コマさん|プリチー|D|牛乳
100|ししコマ|プリチー|A|牛乳
101|コマじろう|プリチー|D|牛乳
102|とらじろう|プリチー|A|牛乳
103|バク|プリチー|D|ジュース
104|ハク|プリチー|C|ジュース
105|キュン太郎|プリチー|C|ハンバーガー
106|ズキュキュン太|プリチー|B|ハンバーガー
107|裏キュン太|プリチー|A|ハンバーガー
108|ゆきおんな|プリチー|B|駄菓子
109|ふぶき姫|プリチー|S|駄菓子
110|百鬼姫|プリチー|S|駄菓子
111|ワカメくん|ポカポカ|E|ラーメン
112|コンブさん|ポカポカ|E|ラーメン
113|メカブちゃん|ポカポカ|D|ラーメン
114|うらやましろう|ポカポカ|E|ラーメン
115|つまみぐいのすけ|ポカポカ|D|ラーメン
116|ひも爺|ポカポカ|E|おにぎり
117|くいい爺|ポカポカ|B|おにぎり
118|こめ爺|ポカポカ|B|おにぎり
119|びんボーイ|ポカポカ|D|牛乳
120|らくてん童|ポカポカ|C|牛乳
121|ぜっこう蝶|ポカポカ|D|ジュース
122|ゼッコウ蝶|ポカポカ|D|ジュース
123|サイコウ蝶|ポカポカ|A|ジュース
124|アゲアゲハ|ポカポカ|S|ジュース
125|ホノボーノ|ポカポカ|C|パン
126|ヒョウヘンヌ|ポカポカ|A|パン
127|ヒョウヘンナ|ポカポカ|A|パン
128|サンタク老師|ポカポカ|B|牛乳
129|ふくろじじい|ポカポカ|B|牛乳
130|さいの目入道|ポカポカ|A|駄菓子
131|ゾロ目大明神|ポカポカ|A|駄菓子
132|雷オトン|ポカポカ|A|肉
133|絶オジイ|ポカポカ|S|肉
134|聖オカン|ポカポカ|S|野菜
135|心オバア|ポカポカ|S|野菜
136|みちび鬼|ウスラカゲ|E|駄菓子
137|えこひい鬼|ウスラカゲ|D|駄菓子
138|かたのり小僧|ウスラカゲ|E|駄菓子
139|かたのり親方|ウスラカゲ|C|駄菓子
140|ぎっくり男|ウスラカゲ|B|駄菓子
141|ネガティブーン|ウスラカゲ|E|ジュース
142|ジャネガブーン|ウスラカゲ|C|ジュース
143|かゆかゆ|ウスラカゲ|A|ジュース
144|ジミー|ウスラカゲ|E|おにぎり
145|カゲロー|ウスラカゲ|B|おにぎり
146|カイム|ウスラカゲ|A|おにぎり
147|ヒキコウモリ|ウスラカゲ|D|肉
148|トジコウモリ|ウスラカゲ|A|肉
149|ヤドコウモリ|ウスラカゲ|A|肉
150|ぎしんあん鬼|ウスラカゲ|D|中華
151|ガ鬼|ウスラカゲ|D|中華
152|あまのじゃく|ウスラカゲ|B|中華
153|ネクラマテング|ウスラカゲ|C|野菜
154|ヨミテング|ウスラカゲ|B|野菜
155|魔ガサス|ウスラカゲ|A|野菜
156|ウ魔|ウスラカゲ|A|野菜
157|デビビル|ウスラカゲ|A|ラーメン
158|デビビラン|ウスラカゲ|S|ラーメン
159|虫歯伯爵|ウスラカゲ|S|ラーメン
160|ドケチング|ウスラカゲ|S|肉
161|ヤミまろ|ウスラカゲ|S|肉
162|イガイガグリ|ブキミー|E|パン
163|チクチクウニ|ブキミー|D|パン
164|ヨコドリ|ブキミー|D|ハンバーガー
165|はらおドリ|ブキミー|D|ハンバーガー
166|トホホギス|ブキミー|E|パン
167|ブカッコウ|ブキミー|C|パン
168|死神鳥|ブキミー|A|パン
169|じんめん犬|ブキミー|E|中華
170|かおベロス|ブキミー|B|中華
171|三途の犬|ブキミー|A|中華
172|じめりんぼう|ブキミー|E|ジュース
173|雨ふらし|ブキミー|B|ジュース
174|こおりんぼう|ブキミー|E|ジュース
175|化けあられ|ブキミー|B|ジュース
176|たらりん|ブキミー|D|ジュース
177|口だけおんな|ブキミー|D|パン
178|おつぼね様|ブキミー|C|パン
179|ドンヨリーヌ|ブキミー|D|パン
180|おならず者|ブキミー|C|牛乳
181|へこ鬼神|ブキミー|A|牛乳
182|おすべり様|ブキミー|A|中華
183|おしっしょう|ブキミー|A|中華
184|しわくちゃん|ブキミー|B|牛乳
185|老いらん|ブキミー|S|牛乳
186|ふじみ御前|ブキミー|S|牛乳
187|フゥミン|ブキミー|S|駄菓子
188|おねむの精|ブキミー|S|駄菓子
189|ツチノコ|ニョロロン|E|ハンバーガー
190|フクリュウ|ニョロロン|A|ハンバーガー
191|ツチノコパンダ|ニョロロン|A|ハンバーガー
192|笑ウツボ|ニョロロン|D|肉
193|歌ウナギ|ニョロロン|C|肉
194|大蛇のツボ|ニョロロン|C|肉
195|キライギョ|ニョロロン|D|肉
196|ゾウオ|ニョロロン|B|肉
197|ギャクジョウオ|ニョロロン|A|肉
198|りゅーくん|ニョロロン|D|中華
199|龍神|ニョロロン|S|中華
200|青龍|ニョロロン|S|中華
201|ボー坊|ニョロロン|C|駄菓子
202|しどろもどろ|ニョロロン|B|駄菓子
203|ミチクサメ|ニョロロン|C|野菜
204|トーシロザメ|ニョロロン|B|野菜
205|ムダヅカイ|ニョロロン|C|パン
206|はらわシェル|ニョロロン|B|パン
207|ナガバナ|ニョロロン|C|駄菓子
208|ナガバナナ|ニョロロン|A|駄菓子
209|しきるん蛇|ニョロロン|B|魚介
210|すねスネーク|ニョロロン|B|魚介
211|まむし行司|ニョロロン|A|魚介
212|オロチ|ニョロロン|S|魚介
213|影オロチ|ニョロロン|S|魚介
214|ブシニャン|イサマシ|S|魚介
215|しゅらコマ|フシギ|S|牛乳
216|イケメン犬|ブキミー|S|中華
217|花さか爺|ポカポカ|S|おにぎり
218|山吹鬼|ゴーケツ|S|肉
219|サファイニャン|プリチー|A|魚介
220|エメラルニャン|プリチー|A|魚介
221|ルビーニャン|プリチー|A|魚介
222|トパニャン|プリチー|A|魚介
223|ダイヤニャン|プリチー|A|魚介`;

export const YOKAI: Yokai[] = RAW.trim().split("\n").map((line) => {
  const [noStr = "0", name = "", tribeShort = "", rankStr = "E", favorite = ""] = line.split("|");
  const no = Number(noStr);
  const tribe = `${tribeShort}族`;
  const rank = rankStr as Rank;
  const id = LEGACY_ID_BY_NO[no] ?? `y${String(no).padStart(3, "0")}`;
  const custom = CUSTOM[id];
  const isLegend = no >= 214 && no <= 218;
  const comments = TRIBE_COMMENT[tribe] ?? ["妖怪の気配がする…！"];
  return {
    id,
    no,
    name,
    tribe,
    color: custom?.color ?? TRIBE_COLORS[tribe] ?? "#888888",
    rank,
    rarity: id === "tsuchinokopanda" || isLegend ? "レジェンド" : RANK_RARITY[rank],
    favorite,
    // ツチノコパンダは約0.5%の特別枠（App側で判定）。レジェンドはSよりさらに稀
    weight: id === "tsuchinokopanda" ? 0 : isLegend ? 3 : RANK_WEIGHT[rank],
    comment: custom?.comment ?? `${comments[no % comments.length]} 好物は${favorite}だよ！`,
    silhouette: custom?.silhouette ?? TRIBE_SILHOUETTE[tribe] ?? ROUND,
    isLegend,
  };
});

/** エンマ大王：223体には含めない特別枠。全223種登録で仲間になる */
export const ENMA: Yokai = {
  id: "enma",
  no: null,
  name: "エンマ大王",
  tribe: "エンマ族",
  color: "#d4a017",
  rank: "S",
  rarity: "レジェンド",
  favorite: "中華",
  weight: 0,
  comment: "妖魔界の王が君に取り憑いているとはな！光栄に思うがいい！",
 
  silhouette: KING,
};

/**
 * 零式の追加妖怪（妖怪ウォッチ2の代表的な妖怪20体）。
 * 全223種コンプリートで零式をゲットすると見えるようになり、出現プールに
 * 加わる。それまでは大辞典にも枠を出さない。
 * 事実データ（名前・種族・ランク・好物）のみ使用し、画像・説明文は
 * コピーしていない。コメントは自作。
 * ウィスパー／USAピョン／トムニャン／フユニャンは旧版の記録IDを引き継ぐ。
 */
const ZERO_RAW: Array<{
  id: string;
  name: string;
  tribe: string;
  rank: Rank;
  favorite: string;
  color: string;
  silhouette: string;
  comment: string;
}> = [
  { id: "whisper", name: "ウィスパー", tribe: "ニョロロン族", rank: "D", favorite: "中華", color: "#19b8d6", silhouette: GHOST, comment: "知ったかぶりが止まらないウィッス！妖怪執事にお任せを！" },
  { id: "usapyon", name: "USAピョン", tribe: "ウスラカゲ族", rank: "B", favorite: "ハンバーガー", color: "#2f6fd6", silhouette: RABBIT, comment: "ダニィ！ロケットはまだ完成してないダニ！手伝うダニ！" },
  { id: "tomnyan", name: "トムニャン", tribe: "プリチー族", rank: "B", favorite: "魚介", color: "#ff5f9e", silhouette: CAT, comment: "ハロー！アメリカから来たニャン！日本は最高だニャン！" },
  { id: "fuunyan", name: "フユニャン", tribe: "イサマシ族", rank: "B", favorite: "魚介", color: "#e6392b", silhouette: FLAME_CAT, comment: "熱い心で空を駆けるニャン！正義は勝つニャン！" },
  { id: "bjibanyan", name: "Bジバニャン", tribe: "プリチー族", rank: "B", favorite: "チョコボー", color: "#3a3f4a", silhouette: CAT, comment: "鬼時間仕様のスーツでキメてるニャン！" },
  { id: "komasan-s", name: "コマさんS", tribe: "プリチー族", rank: "S", favorite: "牛乳", color: "#ffd54a", silhouette: DOG, comment: "もんげー！いつの間にかSランクになってたズラ！" },
  { id: "komajiro-s", name: "コマじろうS", tribe: "プリチー族", rank: "S", favorite: "牛乳", color: "#ffb74d", silhouette: DOG, comment: "Sランクのオラ、ちょっとかっこいいズラ！" },
  { id: "jibanyan-s", name: "ジバニャンS", tribe: "プリチー族", rank: "S", favorite: "チョコボー", color: "#ff8a3d", silhouette: FLAME_CAT, comment: "鬼の力をまとったジバニャンだニャン！" },
  { id: "nurarihyon", name: "ぬらりひょん", tribe: "ウスラカゲ族", rank: "S", favorite: "中華", color: "#5b4a8a", silhouette: PRINCESS, comment: "妖魔界の重鎮が、君の後ろに立っている…" },
  { id: "darknyan", name: "ダークニャン", tribe: "ブキミー族", rank: "A", favorite: "魚介", color: "#232733", silhouette: FLAME_CAT, comment: "闇のヒーロー、参上だニャン…" },
  { id: "jibakoma", name: "ジバコマ", tribe: "プリチー族", rank: "A", favorite: "チョコボー", color: "#ff9e57", silhouette: CAT, comment: "ジバニャンとコマさんが合体しちゃったニャン！" },
  { id: "golnyan", name: "ゴルニャン", tribe: "ゴーケツ族", rank: "S", favorite: "チョコボー", color: "#ffc61a", silhouette: ROBOT, comment: "黄金に輝くロボットニャンだニャン！" },
  { id: "robonyan-f", name: "ロボニャンF型", tribe: "ゴーケツ族", rank: "A", favorite: "チョコボー", color: "#7db8ff", silhouette: ROBOT, comment: "未来から来たロボニャンの新型だニャン！" },
  { id: "warunyan", name: "ワルニャン", tribe: "プリチー族", rank: "B", favorite: "チョコボー", color: "#8a5a3b", silhouette: CAT, comment: "ワルい顔してるけど、チョコボーには弱いニャン" },
  { id: "buchinyan", name: "ブチニャン", tribe: "プリチー族", rank: "C", favorite: "チョコボー", color: "#f2f2f2", silhouette: CAT, comment: "ジバニャンとウィスパーが合体したニャーウィッス！" },
  { id: "dorotabou", name: "泥田坊", tribe: "イサマシ族", rank: "C", favorite: "おでん", color: "#6d8f3f", silhouette: ROUND, comment: "田んぼの泥から生まれた妖怪だよ" },
  { id: "monomanekin", name: "モノマネキン", tribe: "ゴーケツ族", rank: "D", favorite: "駄菓子", color: "#c9a86a", silhouette: PRINCESS, comment: "誰にでもそっくりに変身できるよ" },
  { id: "yukionna", name: "ゆきおんな", tribe: "プリチー族", rank: "B", favorite: "駄菓子", color: "#a8d8f0", silhouette: PRINCESS, comment: "雪の日は、ゆきおんなが近くにいるかも" },
  { id: "hanakosan", name: "花子さん", tribe: "ブキミー族", rank: "C", favorite: "スナック", color: "#7b3fd4", silhouette: PRINCESS, comment: "学校のトイレで噂のあの子だよ…" },
  { id: "yamikyuubi", name: "ヤミキュウビ", tribe: "フシギ族", rank: "S", favorite: "おでん", color: "#4a2d6b", silhouette: FOX, comment: "闇をまとった九尾の狐が現れた…！" },
];

export const ZERO_YOKAI: Yokai[] = ZERO_RAW.map((y) => ({
  ...y,
  no: null,
  rarity: RANK_RARITY[y.rank],
  weight: RANK_WEIGHT[y.rank],
  watchTier: 1,
}));

/** 旧版で出現していた4体（既存の図鑑記録は思い出枠として残す） */
export const LEGACY_YOKAI: Yokai[] = ZERO_YOKAI.filter((y) =>
  ["whisper", "usapyon", "tomnyan", "fuunyan"].includes(y.id),
);

export const ALL_YOKAI: Yokai[] = [...YOKAI, ENMA, ...ZERO_YOKAI];
export const YOKAI_BY_ID = new Map(ALL_YOKAI.map((y) => [y.id, y]));
export const POOL_IDS = new Set(YOKAI.map((y) => y.id));
export const ZERO_IDS = new Set(ZERO_YOKAI.map((y) => y.id));

export const RARITY_STARS: Record<Rarity, number> = {
  "ノーマル": 1,
  "レア": 2,
  "スーパーレア": 3,
  "超レア": 4,
  "激レア": 5,
  "レジェンド": 5,
};

/** 記念バッジ（図鑑の種類数で解放） */
export const BADGES = [
  { species: 1, label: "はじめの1種", note: "レンズデビュー！" },
  { species: 10, label: "10種コンプ", note: "妖怪ハンターの卵" },
  { species: 50, label: "50種コンプ", note: "立派な妖怪博士" },
  { species: 100, label: "100種コンプ", note: "大辞典マスター" },
  { species: 150, label: "150種コンプ", note: "妖魔界の有名人" },
  { species: 200, label: "200種コンプ", note: "あと少しで伝説" },
  { species: 223, label: "全223種コンプ", note: "伝説のレンズ使い" },
] as const;
