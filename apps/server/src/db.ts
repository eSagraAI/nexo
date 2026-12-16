import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type StatementResultingChanges } from 'node:sqlite'

export type Db = DatabaseSync
export type SqlParam = string | number | null | bigint | Uint8Array

interface Migration {
  version: number
  sql: string
}

const migrations: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        status_emoji TEXT NOT NULL DEFAULT '',
        status_text TEXT NOT NULL DEFAULT '',
        avatar_color TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_sessions_user ON sessions(user_id);

      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        invite_code TEXT NOT NULL UNIQUE,
        created_by TEXT NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL
      );

      CREATE TABLE workspace_members (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
        joined_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, user_id)
      );
      CREATE INDEX idx_workspace_members_user ON workspace_members(user_id);

      CREATE TABLE channels (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL CHECK (kind IN ('public', 'private', 'dm')),
        dm_key TEXT UNIQUE,
        created_by TEXT NOT NULL REFERENCES users(id),
        last_seq INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_channels_workspace ON channels(workspace_id);
      CREATE UNIQUE INDEX idx_channels_workspace_name
        ON channels(workspace_id, lower(name))
        WHERE kind != 'dm';

      CREATE TABLE channel_members (
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
        last_read_seq INTEGER NOT NULL DEFAULT 0,
        joined_at TEXT NOT NULL,
        PRIMARY KEY (channel_id, user_id)
      );
      CREATE INDEX idx_channel_members_user ON channel_members(user_id);

      CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        parent_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
        content TEXT NOT NULL,
        client_msg_id TEXT,
        seq INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        edited_at TEXT,
        deleted_at TEXT,
        UNIQUE (channel_id, seq)
      );
      CREATE UNIQUE INDEX idx_messages_client
        ON messages(channel_id, user_id, client_msg_id)
        WHERE client_msg_id IS NOT NULL;
      CREATE INDEX idx_messages_channel_parent_seq
        ON messages(channel_id, parent_id, seq);
      CREATE INDEX idx_messages_parent ON messages(parent_id, seq);
      CREATE INDEX idx_messages_workspace_created ON messages(workspace_id, created_at);

      CREATE TABLE reactions (
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        emoji TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (message_id, user_id, emoji)
      );

      CREATE TABLE files (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
        message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
        uploader_id TEXT NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        storage_key TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_files_message ON files(message_id);
    `,
  },
  {
    version: 2,
    sql: `
      CREATE TABLE pinned_messages (
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        pinned_by TEXT NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_pinned_channel ON pinned_messages(channel_id, created_at DESC);

      CREATE TABLE saved_messages (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, message_id)
      );
      CREATE INDEX idx_saved_user_created ON saved_messages(user_id, created_at DESC);
    `,
  },
  {
    version: 3,
    sql: `
      ALTER TABLE users ADD COLUMN is_agent INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE agents (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        description TEXT NOT NULL DEFAULT '',
        token_hash TEXT NOT NULL UNIQUE,
        adapter_name TEXT,
        adapter_version TEXT,
        created_by TEXT REFERENCES users(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_agents_workspace ON agents(workspace_id);

      CREATE TABLE agent_turns (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        trigger_message_id TEXT,
        reply_message_id TEXT,
        parent_id TEXT,
        status TEXT NOT NULL CHECK (status IN ('running', 'waiting_approval', 'completed', 'cancelled', 'failed')),
        stop_reason TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX idx_agent_turns_channel ON agent_turns(channel_id, created_at DESC);
      CREATE INDEX idx_agent_turns_agent ON agent_turns(agent_id, created_at DESC);

      CREATE TABLE agent_approvals (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        turn_id TEXT NOT NULL REFERENCES agent_turns(id) ON DELETE CASCADE,
        tool_call_id TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT,
        input TEXT,
        options TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
        selected_option_id TEXT,
        decided_by TEXT REFERENCES users(id),
        decided_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_agent_approvals_channel ON agent_approvals(channel_id, status, created_at);
      CREATE INDEX idx_agent_approvals_turn ON agent_approvals(turn_id);

      CREATE TABLE agent_audit (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
        agent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        turn_id TEXT,
        type TEXT NOT NULL,
        summary TEXT NOT NULL,
        data TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_agent_audit_workspace ON agent_audit(workspace_id, created_at DESC);
    `,
  },
  {
    version: 4,
    sql: `
      ALTER TABLE channels ADD COLUMN channel_type TEXT NOT NULL DEFAULT 'chat';
      ALTER TABLE channels ADD COLUMN post_permission TEXT NOT NULL DEFAULT 'everyone';

      CREATE TABLE forum_topics (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'resolved', 'closed')),
        tags TEXT NOT NULL DEFAULT '[]',
        accepted_reply_id TEXT,
        pinned_reply_id TEXT,
        created_by TEXT NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL,
        last_activity_at TEXT NOT NULL
      );
      CREATE INDEX idx_forum_topics_channel ON forum_topics(channel_id, last_activity_at DESC);
      CREATE INDEX idx_forum_topics_message ON forum_topics(message_id);

      CREATE TABLE forum_reply_meta (
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        topic_id TEXT NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
        quote_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_forum_reply_topic ON forum_reply_meta(topic_id);

      CREATE TABLE forum_subscriptions (
        topic_id TEXT NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        mode TEXT NOT NULL CHECK (mode IN ('subscribed', 'muted')),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (topic_id, user_id)
      );

      CREATE TABLE forum_audit (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
        topic_id TEXT,
        actor_id TEXT NOT NULL REFERENCES users(id),
        type TEXT NOT NULL,
        summary TEXT NOT NULL,
        data TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_forum_audit_channel ON forum_audit(channel_id, created_at DESC);
    `,
  },
  {
    version: 5,
    sql: `
      ALTER TABLE agents ADD COLUMN test_mode INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agents ADD COLUMN max_turns_per_hour INTEGER NOT NULL DEFAULT 60;
      ALTER TABLE agents ADD COLUMN max_turns_per_day INTEGER NOT NULL DEFAULT 300;
      ALTER TABLE agents ADD COLUMN max_tokens_per_day INTEGER NOT NULL DEFAULT 200000;
      ALTER TABLE agents ADD COLUMN max_cost_per_day_usd REAL NOT NULL DEFAULT 5;
      ALTER TABLE agents ADD COLUMN turn_timeout_seconds REAL NOT NULL DEFAULT 120;

      ALTER TABLE agent_turns ADD COLUMN input_tokens INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agent_turns ADD COLUMN output_tokens INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agent_turns ADD COLUMN total_tokens INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE agent_turns ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0;

      ALTER TABLE agent_approvals ADD COLUMN simulated INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE agent_approval_rules (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL DEFAULT '',
        tool_kind TEXT NOT NULL,
        policy TEXT NOT NULL CHECK (policy IN ('always', 'never', 'outside_test')),
        updated_at TEXT NOT NULL,
        UNIQUE (agent_id, channel_id, tool_kind)
      );
      CREATE INDEX idx_agent_approval_rules_agent ON agent_approval_rules(agent_id);
    `,
  },
  {
    version: 6,
    sql: `
      ALTER TABLE messages ADD COLUMN embed_type TEXT;
      ALTER TABLE messages ADD COLUMN embed_id TEXT;

      CREATE TABLE notes (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        scope_type TEXT NOT NULL CHECK (scope_type IN ('channel', 'topic')),
        scope_id TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL REFERENCES users(id),
        updated_by TEXT REFERENCES users(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (scope_type, scope_id)
      );
      CREATE INDEX idx_notes_channel ON notes(channel_id);

      CREATE TABLE note_versions (
        id TEXT PRIMARY KEY,
        note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        author_id TEXT NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL,
        UNIQUE (note_id, version)
      );
      CREATE INDEX idx_note_versions_note ON note_versions(note_id, version DESC);

      CREATE TABLE lists (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        template TEXT NOT NULL DEFAULT 'blank',
        created_by TEXT NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_lists_channel ON lists(channel_id, updated_at DESC);

      CREATE TABLE list_columns (
        id TEXT PRIMARY KEY,
        list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('text', 'person', 'date', 'status', 'tag')),
        options TEXT NOT NULL DEFAULT '[]',
        position INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_list_columns_list ON list_columns(list_id, position);

      CREATE TABLE list_rows (
        id TEXT PRIMARY KEY,
        list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        due_date TEXT,
        created_by TEXT REFERENCES users(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_list_rows_list ON list_rows(list_id, position);

      CREATE TABLE list_cells (
        row_id TEXT NOT NULL REFERENCES list_rows(id) ON DELETE CASCADE,
        column_id TEXT NOT NULL REFERENCES list_columns(id) ON DELETE CASCADE,
        value TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (row_id, column_id)
      );

      CREATE TABLE list_row_comments (
        id TEXT PRIMARY KEY,
        row_id TEXT NOT NULL REFERENCES list_rows(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_list_row_comments_row ON list_row_comments(row_id, created_at);

      CREATE TABLE scheduled_messages (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        parent_id TEXT,
        content TEXT NOT NULL,
        embed_type TEXT,
        embed_id TEXT,
        scheduled_for TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'cancelled', 'failed')),
        error TEXT,
        sent_message_id TEXT,
        created_at TEXT NOT NULL,
        sent_at TEXT,
        cancelled_at TEXT
      );
      CREATE INDEX idx_scheduled_user ON scheduled_messages(user_id, scheduled_for);
      CREATE INDEX idx_scheduled_due ON scheduled_messages(status, scheduled_for);

      CREATE TABLE reminders (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        remind_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'cancelled')),
        created_at TEXT NOT NULL,
        sent_at TEXT,
        cancelled_at TEXT
      );
      CREATE INDEX idx_reminders_user ON reminders(user_id, remind_at);
      CREATE INDEX idx_reminders_due ON reminders(status, remind_at);
    `,
  },
]

export function openDatabase(dbPath: string): Db {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA foreign_keys = ON;')
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;')
    db.exec('PRAGMA synchronous = NORMAL;')
  }
  runMigrations(db)
  return db
}

function runMigrations(db: Db): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
  let current = Number(row?.user_version ?? 0)
  for (const migration of migrations) {
    if (migration.version <= current) continue
    db.exec('BEGIN IMMEDIATE;')
    try {
      db.exec(migration.sql)
      db.exec(`PRAGMA user_version = ${migration.version};`)
      db.exec('COMMIT;')
      current = migration.version
    } catch (error) {
      db.exec('ROLLBACK;')
      throw error
    }
  }
}

export function all<T>(db: Db, sql: string, ...params: SqlParam[]): T[] {
  return db.prepare(sql).all(...params) as unknown as T[]
}

export function get<T>(db: Db, sql: string, ...params: SqlParam[]): T | undefined {
  return db.prepare(sql).get(...params) as unknown as T | undefined
}

export function run(db: Db, sql: string, ...params: SqlParam[]): StatementResultingChanges {
  return db.prepare(sql).run(...params)
}

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;')
  try {
    const result = fn()
    db.exec('COMMIT;')
    return result
  } catch (error) {
    db.exec('ROLLBACK;')
    throw error
  }
}
