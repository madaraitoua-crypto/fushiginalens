// 図鑑データの保存先切り替え。
//
// Muse上のSpaceではサーバーアクション（共有DB）に保存する。GitHub Pages
// のような静的公開ではサーバーが無いので、同じ形のデータをこの端末の
// localStorageに保存する（遊ぶ人ごとに自分の図鑑になる）。判定・写真処理は
// どちらでもブラウザ内だけで完結する。
//
// サーバーが「無い」と確定したら（404/405/501）ローカル保存に切り替え、
// その印を残して以後は直接ローカルを使う。一時的な通信失敗では今回だけ
// ローカルで応答し、印は残さない（次回サーバーへ再接続を試みる）。
// サーバーのエラー（500など）では切り替えず、エラーとして扱う。

import { api, type ApiResponse } from "./api";
import { JEWEL_IDS, LEGEND_IDS, LEGEND_SEALS, POOL_IDS, ZERO_IDS } from "./yokai";

type CollectionData = ApiResponse<typeof api, "getCollection">;
type RecordData = ApiResponse<typeof api, "recordSighting">;
type Entry = CollectionData["entries"][number];

const STORE_KEY = "husigi-lens-collection-v1";
const LOCAL_MODE_KEY = "husigi-lens-local-mode";
const POOL_TOTAL = 223;
const ZERO_TOTAL = ZERO_IDS.size;

interface LocalStore {
  entries: Entry[];
  noNewStreak: number;
  questStreak: number;
  questLastDay: number; // YYYYMMDD
}

function emptyStore(): LocalStore {
  return { entries: [], noNewStreak: 0, questStreak: 0, questLastDay: 0 };
}

function loadStore(): LocalStore {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return emptyStore();
    const parsed = JSON.parse(raw) as Partial<LocalStore>;
    return {
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      noNewStreak: parsed.noNewStreak ?? 0,
      questStreak: parsed.questStreak ?? 0,
      questLastDay: parsed.questLastDay ?? 0,
    };
  } catch {
    return emptyStore();
  }
}

function saveStore(store: LocalStore): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    // 保存できない環境（プライベートモード等）でも遊び自体は続ける
  }
}

function dayNumber(dateStr: string): number {
  return Number(dateStr.replaceAll("-", ""));
}

function prevDayNumber(dateStr: string): number {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return Number(d.toISOString().slice(0, 10).replaceAll("-", ""));
}

/** お題連続記録は、最後のクリアが今日か昨日でなければ途切れている */
function liveQuestStreak(streak: number, lastDay: number, today: string | undefined): number {
  if (!today || lastDay === 0) return today ? 0 : streak;
  return lastDay === dayNumber(today) || lastDay === prevDayNumber(today) ? streak : 0;
}

function summarize(
  store: LocalStore,
  today: string | undefined,
  unlock: { unlockedLegends: string[]; justUnlockedEnma: boolean } = {
    unlockedLegends: [],
    justUnlockedEnma: false,
  },
): CollectionData {
  return {
    entries: store.entries,
    speciesCount: Math.min(
      store.entries.filter((e) => POOL_IDS.has(e.yokaiId)).length,
      POOL_TOTAL,
    ),
    poolTotal: POOL_TOTAL,
    zeroCount: store.entries.filter((e) => ZERO_IDS.has(e.yokaiId)).length,
    zeroTotal: ZERO_TOTAL,
    enmaJoined: store.entries.some((e) => e.yokaiId === "enma"),
    justUnlockedLegends: unlock.unlockedLegends,
    justUnlockedEnma: unlock.justUnlockedEnma,
    noNewStreak: store.noNewStreak,
    questStreak: liveQuestStreak(store.questStreak, store.questLastDay, today),
    questClearedToday: today !== undefined && store.questLastDay === dayNumber(today),
    totalShots: store.entries.reduce((sum, e) => sum + e.count, 0),
  };
}

/**
 * 封印妖怪8体がそろったレジェンドを解放する（登録済みはそのまま保持）。
 * 全223種そろったらエンマ大王も仲間になる。サーバー版と同じ判定。
 */
function unlockSealedLegends(
  store: LocalStore,
  date: string,
): { unlockedLegends: string[]; justUnlockedEnma: boolean } {
  const registered = new Set(store.entries.map((e) => e.yokaiId));
  const unlockedLegends: string[] = [];
  for (const [legendId, seals] of Object.entries(LEGEND_SEALS)) {
    if (!registered.has(legendId) && seals.every((id) => registered.has(id))) {
      store.entries.push({ yokaiId: legendId, count: 1, firstSeen: date, lastSeen: date });
      registered.add(legendId);
      unlockedLegends.push(legendId);
    }
  }
  const speciesCount = Math.min(
    store.entries.filter((e) => POOL_IDS.has(e.yokaiId)).length,
    POOL_TOTAL,
  );
  let justUnlockedEnma = false;
  if (speciesCount >= POOL_TOTAL && !registered.has("enma")) {
    store.entries.push({ yokaiId: "enma", count: 1, firstSeen: date, lastSeen: date });
    justUnlockedEnma = true;
  }
  return { unlockedLegends, justUnlockedEnma };
}

function localGetCollection(today: string | undefined): CollectionData {
  const store = loadStore();
  // 読み込み時に、封印がそろっているレジェンドを自動で解放する
  const unlock = today
    ? unlockSealedLegends(store, today)
    : { unlockedLegends: [] as string[], justUnlockedEnma: false };
  if (unlock.unlockedLegends.length > 0 || unlock.justUnlockedEnma) saveStore(store);
  return summarize(store, today, unlock);
}

function localRecordSighting(args: {
  yokaiId: string;
  date: string;
  questClear?: boolean;
}): RecordData {
  const store = loadStore();
  const registeredBefore = new Set(store.entries.map((e) => e.yokaiId));
  const speciesBefore = Math.min(
    store.entries.filter((e) => POOL_IDS.has(e.yokaiId)).length,
    POOL_TOTAL,
  );
  const current = store.entries.find((e) => e.yokaiId === args.yokaiId);
  // レジェンドは封印を解いたときだけ仲間になる（直接の登録は受け付けない）
  if (!current && LEGEND_IDS.has(args.yokaiId)) {
    throw new Error("レジェンド妖怪は封印を解かないと仲間にならないよ。");
  }
  // 宝石ニャンは今後のアップデートまでレンズに現れない（既登録は保持）
  if (!current && JEWEL_IDS.has(args.yokaiId)) {
    throw new Error("この妖怪はまだレンズに現れないよ。");
  }
  let entry: Entry;
  if (current) {
    current.count += 1;
    if (args.date < current.firstSeen) current.firstSeen = args.date;
    if (args.date > current.lastSeen) current.lastSeen = args.date;
    entry = { ...current };
  } else {
    entry = { yokaiId: args.yokaiId, count: 1, firstSeen: args.date, lastSeen: args.date };
    store.entries.push(entry);
  }
  const isNewSpecies = !current && (POOL_IDS.has(args.yokaiId) || ZERO_IDS.has(args.yokaiId));

  store.noNewStreak = isNewSpecies ? 0 : store.noNewStreak + 1;

  const today = dayNumber(args.date);
  let questStreak = liveQuestStreak(store.questStreak, store.questLastDay, args.date);
  if (args.questClear && store.questLastDay !== today) {
    questStreak = store.questLastDay === prevDayNumber(args.date) ? questStreak + 1 : 1;
    store.questLastDay = today;
  }
  store.questStreak = questStreak;

  // 封印妖怪8体がそろった瞬間にレジェンドが仲間になり、
  // 全223種そろった瞬間にエンマ大王が仲間になる
  const { unlockedLegends, justUnlockedEnma } = unlockSealedLegends(store, args.date);
  const speciesCount = Math.min(
    store.entries.filter((e) => POOL_IDS.has(e.yokaiId)).length,
    POOL_TOTAL,
  );
  // この新規登録で開いた鍵の数（数だけ。封印妖怪は特定できない形で返す）
  const locksOpened: number[] = [];
  if (isNewSpecies) {
    const registeredAfter = new Set(store.entries.map((e) => e.yokaiId));
    for (const [legendId, seals] of Object.entries(LEGEND_SEALS)) {
      if (!registeredBefore.has(legendId) && seals.includes(args.yokaiId)) {
        locksOpened.push(seals.filter((id) => registeredAfter.has(id)).length);
      }
    }
  }
  saveStore(store);

  const summary = summarize(store, args.date);
  return {
    entry,
    isNewSpecies,
    speciesCount,
    poolTotal: POOL_TOTAL,
    zeroCount: summary.zeroCount,
    zeroTotal: ZERO_TOTAL,
    justUnlockedZeroWatch: speciesBefore < POOL_TOTAL && speciesCount >= POOL_TOTAL,
    justCompletedZero: isNewSpecies && ZERO_IDS.has(args.yokaiId) && summary.zeroCount >= ZERO_TOTAL,
    enmaJoined: summary.enmaJoined,
    justUnlockedEnma,
    justUnlockedLegends: unlockedLegends,
    locksOpened,
    noNewStreak: store.noNewStreak,
    questStreak,
    totalShots: summary.totalShots,
  };
}

function localResetCollection(): { ok: boolean } {
  saveStore(emptyStore());
  return { ok: true };
}

/** サーバー自体が無い環境（静的公開）と確定できるかどうか */
function isBackendMissing(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 404 || status === 405 || status === 501;
}

/** 一時的な通信失敗（オフライン等）。恒久的な切り替えはしない */
function isNetworkFailure(error: unknown): boolean {
  return error instanceof TypeError;
}

function localModeOn(): boolean {
  try {
    return localStorage.getItem(LOCAL_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

function turnLocalModeOn(): void {
  try {
    localStorage.setItem(LOCAL_MODE_KEY, "1");
  } catch {
    // 印を残せなくても今回の切り替えは効く
  }
}

export async function getCollection(args: { date?: string }): Promise<CollectionData> {
  if (localModeOn()) return localGetCollection(args.date);
  try {
    return await api.getCollection(args);
  } catch (error) {
    if (isBackendMissing(error)) turnLocalModeOn();
    else if (!isNetworkFailure(error)) throw error;
    return localGetCollection(args.date);
  }
}

export async function recordSighting(args: {
  yokaiId: string;
  date: string;
  questClear?: boolean;
}): Promise<RecordData> {
  if (localModeOn()) return localRecordSighting(args);
  try {
    return await api.recordSighting(args);
  } catch (error) {
    if (isBackendMissing(error)) turnLocalModeOn();
    else if (!isNetworkFailure(error)) throw error;
    return localRecordSighting(args);
  }
}

export async function resetCollection(): Promise<{ ok: boolean }> {
  if (localModeOn()) return localResetCollection();
  try {
    return await api.resetCollection({});
  } catch (error) {
    if (isBackendMissing(error)) turnLocalModeOn();
    else if (!isNetworkFailure(error)) throw error;
    return localResetCollection();
  }
}
