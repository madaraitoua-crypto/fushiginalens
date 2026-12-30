// Drizzle schema for this space.
//
// The collection book is the only persisted state: which yokai species have
// been photographed, how many times, and on which local dates. Face photos
// and camera frames never leave the browser, so nothing photographic is
// stored here.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const collection = sqliteTable("collection", {
  yokaiId: text("yokai_id").primaryKey(),
  count: integer("count").notNull().default(0),
  firstSeen: text("first_seen").notNull(),
  lastSeen: text("last_seen").notNull(),
});

// Key/value meta (e.g. consecutive non-new sightings for the pity ceiling).
export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: integer("value").notNull().default(0),
});
