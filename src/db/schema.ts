import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  pgTable,
  serial,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';

export const shirtOrders = pgTable(
  'shirt_orders',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 80 }).notNull(),
    shirtNumber: integer('shirt_number').notNull().unique(),
    size: varchar('size', { length: 8 }).notNull(),
    paid: boolean('paid').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('shirt_number_range', sql`${table.shirtNumber} >= 0 AND ${table.shirtNumber} <= 99`),
  ]
);

export const rosterSettings = pgTable('roster_settings', {
  id: integer('id').primaryKey().default(1),
  submissionsOpen: boolean('submissions_open').default(true).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type ShirtOrder = typeof shirtOrders.$inferSelect;
export type NewShirtOrder = typeof shirtOrders.$inferInsert;
