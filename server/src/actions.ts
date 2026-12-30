// Actions for ふしぎなレンズ (unofficial fan site).
//
// Privacy boundary: capturing, judging which yokai is "possessing" the
// person, and composing the result image all happen in the browser. The
// server only ever receives a yokai id, a local date, and whether the
// daily quest was cleared, and stores the collection book
// (species, sighting count, first/last seen dates) plus meta counters:
// pity streak and the daily-quest streak. Sighting counts feed the
// client's duplicate-decay appearance weights. When all 223 pool species are
// registered, Enma is added as a companion (special slot, not part of
// the 223).

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { eq } from "drizzle-orm";
import * as schema from "./schema";

// Pool = YW1 223 species. Most ids are y001..y223; species that existed in
// the earlier 19-yokai version keep their legacy slug id so old collection
// records carry over. "enma" is the special companion slot. The ZERO ids
// are the extra species that join the appearance pool once all 223 pool
// species are registered (the watch upgrade); four of them keep legacy ids
// so old collection records carry over. Future watch tiers add their ids
// to a similar set.
const POOL_LEGACY_IDS = new Set([
  "buyoujinbou", "garaakinbou", "sakigakenosuke", "daraketou", "kyuubi",
  "robonyan", "jibanyan", "komasan", "komajiro", "fubukihime",
  "hikikoumori", "tsuchinokopanda", "orochi", "bushinyan",
]);
const ZERO_IDS = new Set([
  "whisper", "usapyon", "tomnyan", "fuunyan", "bjibanyan", "komasan-s",
  "komajiro-s", "jibanyan-s", "nurarihyon", "darknyan", "jibakoma",
  "golnyan", "robonyan-f", "warunyan", "buchinyan", "dorotabou",
  "monomanekin", "yukionna", "hanakosan", "yamikyuubi",
]);
const YOKAI_ID_PATTERN =
  /^(y(00[1-9]|0[1-9][0-9]|1[0-9][0-9]|2[0-2][0-9])|buyoujinbou|garaakinbou|sakigakenosuke|daraketou|kyuubi|robonyan|jibanyan|komasan|komajiro|fubukihime|hikikoumori|tsuchinokopanda|orochi|bushinyan|enma|whisper|usapyon|tomnyan|fuunyan|bjibanyan|komasan-s|komajiro-s|jibanyan-s|nurarihyon|darknyan|jibakoma|golnyan|robonyan-f|warunyan|buchinyan|dorotabou|monomanekin|yukionna|hanakosan|yamikyuubi)$/;
const POOL_TOTAL = 223;
const ZERO_TOTAL = ZERO_IDS.size;

// Legend seals (configurable placeholder; the owner decides the final
// lists). A legend never appears in the lens: it joins only when all 8 of
// its seal species are registered. Keep this in sync with LEGEND_SEALS in
// client/src/yokai.ts. Seal identities are never shown to players.
const LEGEND_SEALS: Record<string, string[]> = {
  bushinyan: ["y007", "y037", "y076", "jibanyan", "y125", "y136", "y179", "y198"],
  y215: ["y100", "y012", "kyuubi", "y068", "y069", "y041", "y013", "komajiro"],
  y216: ["y169", "y181", "y173", "y185", "y187", "y168", "y182", "y178"],
  y217: ["y116", "y190", "y155", "y079", "y123", "y192", "y157", "y082"],
  y218: ["y025", "y056", "y081", "y110", "y135", "y186", "y159", "y213"],
};
const LEGEND_IDS = new Set(Object.keys(LEGEND_SEALS));

// Jewel nyans (No.219-223) join in a future update; until then they never
// appear in the lens and cannot be newly registered. Already-registered
// ones are kept. Keep in sync with JEWEL_IDS in client/src/yokai.ts.
const JEWEL_IDS = new Set(["y219", "y220", "y221", "y222", "y223"]);

/**
 * Unlock any legend whose 8 seal species are all registered (and Enma once
 * the 223 pool species are complete). Already-registered legends are kept.
 * Returns the legend ids unlocked by this call and whether Enma just joined.
 */
async function unlockSealedLegends(
  ctx: Ctx,
  date: string,
): Promise<{ unlockedLegends: string[]; justUnlockedEnma: boolean }> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.collection);
  const registered = new Set(rows.map((r) => r.yokaiId));
  const unlockedLegends: string[] = [];
  for (const [legendId, seals] of Object.entries(LEGEND_SEALS)) {
    if (!registered.has(legendId) && seals.every((id) => registered.has(id))) {
      await db.insert(schema.collection).values({
        yokaiId: legendId,
        count: 1,
        firstSeen: date,
        lastSeen: date,
      });
      registered.add(legendId);
      unlockedLegends.push(legendId);
    }
  }
  const speciesCount = Math.min(
    [...registered].filter((id) => isPoolId(id)).length,
    POOL_TOTAL,
  );
  let justUnlockedEnma = false;
  if (speciesCount >= POOL_TOTAL && !registered.has("enma")) {
    await db.insert(schema.collection).values({
      yokaiId: "enma",
      count: 1,
      firstSeen: date,
      lastSeen: date,
    });
    justUnlockedEnma = true;
  }
  return { unlockedLegends, justUnlockedEnma };
}
const STREAK_KEY = "no_new_streak";
const QUEST_STREAK_KEY = "quest_streak";
const QUEST_LAST_DAY_KEY = "quest_last_day"; // YYYYMMDD as integer

function isPoolId(id: string): boolean {
  return POOL_LEGACY_IDS.has(id) || /^y\d{3}$/.test(id);
}

function dayNumber(dateStr: string): number {
  return Number(dateStr.replaceAll("-", ""));
}

function prevDayNumber(dateStr: string): number {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return Number(d.toISOString().slice(0, 10).replaceAll("-", ""));
}

/** Quest streak is alive only if the last clear was today or yesterday. */
function liveQuestStreak(streak: number, lastDay: number, today: string | undefined): number {
  if (!today || lastDay === 0) return today ? 0 : streak;
  return lastDay === dayNumber(today) || lastDay === prevDayNumber(today) ? streak : 0;
}

async function readMeta(ctx: Ctx): Promise<Map<string, number>> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.meta);
  return new Map(rows.map((r) => [r.key, r.value]));
}

async function writeMeta(ctx: Ctx, values: Record<string, number>): Promise<void> {
  const db = ctx.db<typeof schema>();
  const existing = await readMeta(ctx);
  for (const [key, value] of Object.entries(values)) {
    if (existing.has(key)) {
      await db.update(schema.meta).set({ value }).where(eq(schema.meta.key, key));
    } else {
      await db.insert(schema.meta).values({ key, value });
    }
  }
}

const entrySchema = z.object({
  yokaiId: z.string(),
  count: z.number(),
  firstSeen: z.string(),
  lastSeen: z.string(),
});

export const Actions = {
  getCollection: defineAction({
    description:
      "Returns the collection book (species, counts, dates), the 223-pool species count, whether the full collection is complete, the pity streak, and the daily-quest clear streak. Pass today's local date so a lapsed quest streak reads as 0.",
    request: z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }),
    response: z.object({
      entries: z.array(entrySchema),
      speciesCount: z.number(),
      poolTotal: z.number(),
      zeroCount: z.number(),
      zeroTotal: z.number(),
      enmaJoined: z.boolean(),
      justUnlockedLegends: z.array(z.string()),
      justUnlockedEnma: z.boolean(),
      noNewStreak: z.number(),
      questStreak: z.number(),
      questClearedToday: z.boolean(),
      totalShots: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // On load, release any legend whose seal species are already complete.
      const unlock = args.date
        ? await unlockSealedLegends(ctx, args.date)
        : { unlockedLegends: [] as string[], justUnlockedEnma: false };
      const rows = await db.select().from(schema.collection);
      const meta = await readMeta(ctx);
      const lastDay = meta.get(QUEST_LAST_DAY_KEY) ?? 0;
      return {
        entries: rows.map((row) => ({
          yokaiId: row.yokaiId,
          count: row.count,
          firstSeen: row.firstSeen,
          lastSeen: row.lastSeen,
        })),
        speciesCount: Math.min(rows.filter((r) => isPoolId(r.yokaiId)).length, POOL_TOTAL),
        poolTotal: POOL_TOTAL,
        zeroCount: rows.filter((r) => ZERO_IDS.has(r.yokaiId)).length,
        zeroTotal: ZERO_TOTAL,
        enmaJoined: rows.some((r) => r.yokaiId === "enma"),
        justUnlockedLegends: unlock.unlockedLegends,
        justUnlockedEnma: unlock.justUnlockedEnma,
        noNewStreak: meta.get(STREAK_KEY) ?? 0,
        questStreak: liveQuestStreak(meta.get(QUEST_STREAK_KEY) ?? 0, lastDay, args.date),
        questClearedToday: args.date !== undefined && lastDay === dayNumber(args.date),
        totalShots: rows.reduce((sum, r) => sum + r.count, 0),
      };
    },
  }),

  recordSighting: defineAction({
    description:
      "Records one lens sighting of a yokai species on a local date (YYYY-MM-DD), with whether today's quest was cleared. Updates the pity streak and quest streak; when the 223rd pool species is registered, the collection is complete. No photo data is accepted or stored.",
    request: z.object({
      yokaiId: z.string().regex(YOKAI_ID_PATTERN),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      questClear: z.boolean().optional(),
    }),
    response: z.object({
      entry: entrySchema,
      isNewSpecies: z.boolean(),
      speciesCount: z.number(),
      poolTotal: z.number(),
      zeroCount: z.number(),
      zeroTotal: z.number(),
      justUnlockedZeroWatch: z.boolean(),
      justCompletedZero: z.boolean(),
      enmaJoined: z.boolean(),
      justUnlockedEnma: z.boolean(),
      justUnlockedLegends: z.array(z.string()),
      // Opened-lock counts for legends whose seal this registration advanced
      // (count only; seal identities are never exposed to players).
      locksOpened: z.array(z.number()),
      noNewStreak: z.number(),
      questStreak: z.number(),
      totalShots: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const beforeRows = await db.select().from(schema.collection);
      const registeredBefore = new Set(beforeRows.map((r) => r.yokaiId));
      const speciesBefore = Math.min(
        beforeRows.filter((r) => isPoolId(r.yokaiId)).length,
        POOL_TOTAL,
      );
      const existing = await db
        .select()
        .from(schema.collection)
        .where(eq(schema.collection.yokaiId, args.yokaiId));
      const current = existing[0];
      // Legends join only by breaking their seal, never by a direct sighting.
      if (!current && LEGEND_IDS.has(args.yokaiId)) {
        throw new Error("レジェンド妖怪は封印を解かないと仲間にならないよ。");
      }
      // Jewel nyans do not appear until a future update (existing ones kept).
      if (!current && JEWEL_IDS.has(args.yokaiId)) {
        throw new Error("この妖怪はまだレンズに現れないよ。");
      }
      let entry: z.infer<typeof entrySchema>;
      if (current) {
        entry = {
          yokaiId: current.yokaiId,
          count: current.count + 1,
          firstSeen: current.firstSeen < args.date ? current.firstSeen : args.date,
          lastSeen: current.lastSeen > args.date ? current.lastSeen : args.date,
        };
        await db
          .update(schema.collection)
          .set({ count: entry.count, firstSeen: entry.firstSeen, lastSeen: entry.lastSeen })
          .where(eq(schema.collection.yokaiId, args.yokaiId));
      } else {
        entry = { yokaiId: args.yokaiId, count: 1, firstSeen: args.date, lastSeen: args.date };
        await db.insert(schema.collection).values(entry);
      }
      const isNewSpecies = !current && (isPoolId(args.yokaiId) || ZERO_IDS.has(args.yokaiId));

      const meta = await readMeta(ctx);
      // Pity streak: consecutive sightings without a new species.
      const noNewStreak = isNewSpecies ? 0 : (meta.get(STREAK_KEY) ?? 0) + 1;

      // Daily-quest streak: consecutive days clearing today's quest.
      const today = dayNumber(args.date);
      const lastDay = meta.get(QUEST_LAST_DAY_KEY) ?? 0;
      let questStreak = liveQuestStreak(meta.get(QUEST_STREAK_KEY) ?? 0, lastDay, args.date);
      let questLastDay = lastDay;
      if (args.questClear && lastDay !== today) {
        questStreak = lastDay === prevDayNumber(args.date) ? questStreak + 1 : 1;
        questLastDay = today;
      }

      await writeMeta(ctx, {
        [STREAK_KEY]: noNewStreak,
        [QUEST_STREAK_KEY]: questStreak,
        [QUEST_LAST_DAY_KEY]: questLastDay,
      });

      // A legend joins the moment its 8th seal species is registered;
      // Enma joins the moment all 223 pool species are registered.
      const { unlockedLegends, justUnlockedEnma } = await unlockSealedLegends(
        ctx,
        args.date,
      );
      const rows = await db.select().from(schema.collection);
      const speciesCount = Math.min(
        rows.filter((r) => isPoolId(r.yokaiId)).length,
        POOL_TOTAL,
      );
      // Which seal locks this new registration opened (counts only).
      const locksOpened: number[] = [];
      if (isNewSpecies) {
        const registeredAfter = new Set(rows.map((r) => r.yokaiId));
        for (const [legendId, seals] of Object.entries(LEGEND_SEALS)) {
          if (
            !registeredBefore.has(legendId) &&
            seals.includes(args.yokaiId)
          ) {
            locksOpened.push(seals.filter((id) => registeredAfter.has(id)).length);
          }
        }
      }
      const zeroCount = rows.filter((r) => ZERO_IDS.has(r.yokaiId)).length;
      ctx.invalidateQueries();
      return {
        entry,
        isNewSpecies,
        speciesCount,
        poolTotal: POOL_TOTAL,
        zeroCount,
        zeroTotal: ZERO_TOTAL,
        // The watch upgrades the moment the 223rd pool species lands
        // (including when a legend unlock completes the 223).
        justUnlockedZeroWatch: speciesBefore < POOL_TOTAL && speciesCount >= POOL_TOTAL,
        justCompletedZero:
          isNewSpecies && ZERO_IDS.has(args.yokaiId) && zeroCount >= ZERO_TOTAL,
        enmaJoined: rows.some((r) => r.yokaiId === "enma"),
        justUnlockedEnma,
        justUnlockedLegends: unlockedLegends,
        locksOpened,
        noNewStreak,
        questStreak,
        totalShots: rows.reduce((sum, r) => sum + r.count, 0),
      };
    },
  }),

  resetCollection: defineAction({
    description: "Owner-only: clears the whole collection book, pity streak, and quest streak so the player can start collecting from scratch.",
    request: z.object({}),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx) {
      // Destructive and shared: only the Space owner may reset the book.
      if (ctx.viewer?.isOwner !== true) {
        throw new Error("図鑑のリセットはサイトの持ち主だけができます。");
      }
      const db = ctx.db<typeof schema>();
      await db.delete(schema.collection);
      await db.delete(schema.meta);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
