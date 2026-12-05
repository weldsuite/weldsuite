/**
 * WeldSlides' tenant tables for the pglite tests, until their migration
 * exists: the DDL of the SeaORM entities in
 * `rust/crates/schema/src/tenant/presentations.rs`,
 * `presentation_versions.rs` and `presentation_publications.rs` (columns,
 * types, nullability, defaults, indexes and foreign keys as declared there).
 * Once `rust/migrations` holds them, `createPgliteDb()` creates them too and
 * `if not exists` makes this a no-op.
 */

import { sql } from 'drizzle-orm';
import type { TenantDb } from '@weldsuite/db/lib/any-db';

const STATEMENTS = [
  `create table if not exists presentations (
     id varchar(255) primary key,
     created_at timestamp not null default now(),
     updated_at timestamp not null default now(),
     file_id varchar(255) not null references files(id),
     revision integer not null default 0,
     snapshot_key varchar(1000),
     snapshot_revision integer not null default 0,
     is_template boolean not null default false,
     template_category varchar(32),
     thumbnail_key varchar(1000),
     updated_by_id varchar(255)
   )`,
  `create index if not exists presentations_file_idx on presentations (file_id)`,
  `create table if not exists presentation_versions (
     id varchar(255) primary key,
     created_at timestamp not null default now(),
     presentation_id varchar(255) not null references presentations(id) on delete cascade,
     revision integer not null,
     name varchar(255),
     snapshot_key varchar(1000) not null,
     size integer not null default 0,
     created_by_id varchar(255)
   )`,
  `create index if not exists presentation_versions_presentation_idx on presentation_versions (presentation_id, created_at)`,
  `create table if not exists presentation_publications (
     id varchar(30) primary key,
     created_at timestamp not null default now(),
     updated_at timestamp not null default now(),
     presentation_id varchar(255) not null references presentations(id) on delete cascade,
     access varchar(16) not null default 'workspace',
     update_automatically boolean not null default true,
     version_id varchar(255),
     snapshot_key varchar(1000),
     expires_at timestamp with time zone,
     created_by_id varchar(255)
   )`,
  `create unique index if not exists presentation_publications_presentation_idx on presentation_publications (presentation_id)`,
];

export async function createSlidesTables(db: TenantDb): Promise<void> {
  for (const statement of STATEMENTS) await db.execute(sql.raw(statement));
}

/** Empties the tables between tests (children first). */
export async function clearSlidesTables(db: TenantDb): Promise<void> {
  for (const table of ['presentation_publications', 'presentation_versions', 'presentations']) await db.execute(sql.raw(`delete from ${table}`));
}

/** A drive file and a deck row, as the Rust create route makes them. */
export async function insertDeck(db: TenantDb, params: { id: string; fileId: string; name: string; snapshotKey: string; userId: string }): Promise<void> {
  await db.execute(sql`
    insert into files (id, file_name, original_name, mime_type, file_size, file_type, storage_path, file_key, bucket, uploaded_by_id, is_public, created_at, updated_at)
    values (${params.fileId}, ${params.name}, ${params.name}, 'application/vnd.weldsuite.presentation+json', 0, 'presentation', ${params.snapshotKey},
            ${params.snapshotKey}, 'private', ${params.userId}, false, now(), now())`);
  await db.execute(sql`
    insert into presentations (id, file_id, snapshot_key, updated_by_id)
    values (${params.id}, ${params.fileId}, ${params.snapshotKey}, ${params.userId})`);
}

export async function insertPublication(
  db: TenantDb,
  params: { id: string; presentationId: string; access?: 'workspace' | 'public'; updateAutomatically: boolean; snapshotKey?: string | null },
): Promise<void> {
  await db.execute(sql`
    insert into presentation_publications (id, presentation_id, access, update_automatically, snapshot_key)
    values (${params.id}, ${params.presentationId}, ${params.access ?? 'workspace'}, ${params.updateAutomatically}, ${params.snapshotKey ?? null}::varchar)`);
}
