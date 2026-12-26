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
  {
    version: 7,
    sql: `
      ALTER TABLE saved_messages ADD COLUMN tag TEXT NOT NULL DEFAULT '';
      ALTER TABLE saved_messages ADD COLUMN note TEXT NOT NULL DEFAULT '';
      ALTER TABLE saved_messages ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
      UPDATE saved_messages SET updated_at = created_at WHERE updated_at = '';

      CREATE VIRTUAL TABLE search_fts USING fts5(
        kind UNINDEXED,
        entity_id UNINDEXED,
        workspace_id UNINDEXED,
        channel_id UNINDEXED,
        author_id UNINDEXED,
        created_at UNINDEXED,
        updated_at UNINDEXED,
        title,
        body,
        tokenize = 'unicode61 remove_diacritics 2'
      );

      CREATE VIEW search_message_documents AS
      SELECT
        'message' AS kind,
        m.id AS entity_id,
        m.workspace_id AS workspace_id,
        m.channel_id AS channel_id,
        m.user_id AS author_id,
        m.created_at AS created_at,
        COALESCE(m.edited_at, m.created_at) AS updated_at,
        '' AS title,
        m.content AS body
      FROM messages m
      JOIN channels c ON c.id = m.channel_id
      WHERE m.deleted_at IS NULL
        AND NOT (m.parent_id IS NULL AND c.channel_type = 'forum');

      CREATE VIEW search_topic_documents AS
      SELECT
        'topic' AS kind,
        t.id AS entity_id,
        t.workspace_id AS workspace_id,
        t.channel_id AS channel_id,
        t.created_by AS author_id,
        t.created_at AS created_at,
        t.last_activity_at AS updated_at,
        t.title AS title,
        trim(
          replace(replace(replace(t.tags, '[', ''), ']', ''), '"', '')
          || ' ' || COALESCE(m.content, '')
        ) AS body
      FROM forum_topics t
      JOIN messages m ON m.id = t.message_id
      WHERE m.deleted_at IS NULL;

      CREATE VIEW search_note_documents AS
      SELECT
        'note' AS kind,
        n.id AS entity_id,
        n.workspace_id AS workspace_id,
        n.channel_id AS channel_id,
        COALESCE(n.updated_by, n.created_by) AS author_id,
        n.created_at AS created_at,
        n.updated_at AS updated_at,
        n.title AS title,
        trim(
          CASE WHEN json_valid(n.content) THEN
            COALESCE((
              SELECT group_concat(txt, ' ') FROM (
                SELECT json_extract(b.value, '$.text') AS txt
                FROM json_each(n.content, '$.blocks') AS b
                UNION ALL
                SELECT json_extract(b.value, '$.url') AS txt
                FROM json_each(n.content, '$.blocks') AS b
                UNION ALL
                SELECT cell.value AS txt
                FROM json_each(n.content, '$.blocks') AS b,
                     json_each(b.value, '$.rows') AS r,
                     json_each(r.value) AS cell
              ) WHERE txt IS NOT NULL AND trim(txt) != ''
            ), '')
          ELSE '' END
        ) AS body
      FROM notes n;

      CREATE VIEW search_list_documents AS
      SELECT
        'list' AS kind,
        l.id AS entity_id,
        l.workspace_id AS workspace_id,
        l.channel_id AS channel_id,
        l.created_by AS author_id,
        l.created_at AS created_at,
        l.updated_at AS updated_at,
        l.title AS title,
        trim(
          COALESCE(l.description, '')
          || ' ' || COALESCE((SELECT group_concat(name, ' ') FROM list_columns WHERE list_id = l.id), '')
          || ' ' || COALESCE((
            SELECT group_concat(c.value, ' ') FROM list_cells c
            JOIN list_rows r ON r.id = c.row_id WHERE r.list_id = l.id
          ), '')
          || ' ' || COALESCE((
            SELECT group_concat(rc.content, ' ') FROM list_row_comments rc
            JOIN list_rows r ON r.id = rc.row_id WHERE r.list_id = l.id
          ), '')
        ) AS body
      FROM lists l;

      CREATE VIEW search_person_documents AS
      SELECT
        'person' AS kind,
        u.id AS entity_id,
        wm.workspace_id AS workspace_id,
        '' AS channel_id,
        u.id AS author_id,
        u.created_at AS created_at,
        u.created_at AS updated_at,
        u.name AS title,
        trim(u.name || ' ' || u.title || ' ' || u.status_text || ' ' || u.email) AS body
      FROM workspace_members wm
      JOIN users u ON u.id = wm.user_id;

      CREATE TRIGGER search_messages_ai AFTER INSERT ON messages BEGIN
        INSERT INTO search_fts SELECT * FROM search_message_documents WHERE entity_id = NEW.id;
        INSERT INTO search_fts SELECT * FROM search_topic_documents
          WHERE entity_id = (SELECT id FROM forum_topics WHERE message_id = NEW.id);
      END;

      CREATE TRIGGER search_messages_au AFTER UPDATE OF content, deleted_at, edited_at, parent_id, channel_id, user_id ON messages BEGIN
        DELETE FROM search_fts WHERE kind = 'message' AND entity_id = NEW.id;
        DELETE FROM search_fts WHERE kind = 'topic' AND entity_id = (SELECT id FROM forum_topics WHERE message_id = NEW.id);
        INSERT INTO search_fts SELECT * FROM search_message_documents WHERE entity_id = NEW.id;
        INSERT INTO search_fts SELECT * FROM search_topic_documents
          WHERE entity_id = (SELECT id FROM forum_topics WHERE message_id = NEW.id);
      END;

      CREATE TRIGGER search_messages_ad AFTER DELETE ON messages BEGIN
        DELETE FROM search_fts WHERE kind = 'message' AND entity_id = OLD.id;
        DELETE FROM search_fts WHERE kind = 'topic' AND entity_id IN (SELECT id FROM forum_topics WHERE message_id = OLD.id);
      END;

      CREATE TRIGGER search_forum_topics_ai AFTER INSERT ON forum_topics BEGIN
        INSERT INTO search_fts SELECT * FROM search_topic_documents WHERE entity_id = NEW.id;
      END;

      CREATE TRIGGER search_forum_topics_au AFTER UPDATE OF title, tags, last_activity_at, state ON forum_topics BEGIN
        DELETE FROM search_fts WHERE kind = 'topic' AND entity_id = NEW.id;
        INSERT INTO search_fts SELECT * FROM search_topic_documents WHERE entity_id = NEW.id;
      END;

      CREATE TRIGGER search_forum_topics_ad AFTER DELETE ON forum_topics BEGIN
        DELETE FROM search_fts WHERE kind = 'topic' AND entity_id = OLD.id;
      END;

      CREATE TRIGGER search_notes_ai AFTER INSERT ON notes BEGIN
        INSERT INTO search_fts SELECT * FROM search_note_documents WHERE entity_id = NEW.id;
      END;

      CREATE TRIGGER search_notes_au AFTER UPDATE OF title, content, updated_at, updated_by, channel_id, scope_type, scope_id ON notes BEGIN
        DELETE FROM search_fts WHERE kind = 'note' AND entity_id = NEW.id;
        INSERT INTO search_fts SELECT * FROM search_note_documents WHERE entity_id = NEW.id;
      END;

      CREATE TRIGGER search_notes_ad AFTER DELETE ON notes BEGIN
        DELETE FROM search_fts WHERE kind = 'note' AND entity_id = OLD.id;
      END;

      CREATE TRIGGER search_lists_ai AFTER INSERT ON lists BEGIN
        INSERT INTO search_fts SELECT * FROM search_list_documents WHERE entity_id = NEW.id;
      END;

      CREATE TRIGGER search_lists_au AFTER UPDATE ON lists BEGIN
        DELETE FROM search_fts WHERE kind = 'list' AND entity_id = NEW.id;
        INSERT INTO search_fts SELECT * FROM search_list_documents WHERE entity_id = NEW.id;
      END;

      CREATE TRIGGER search_lists_ad AFTER DELETE ON lists BEGIN
        DELETE FROM search_fts WHERE kind = 'list' AND entity_id = OLD.id;
      END;

      CREATE TRIGGER search_workspace_members_ai AFTER INSERT ON workspace_members BEGIN
        INSERT INTO search_fts SELECT * FROM search_person_documents
          WHERE workspace_id = NEW.workspace_id AND entity_id = NEW.user_id;
      END;

      CREATE TRIGGER search_workspace_members_ad AFTER DELETE ON workspace_members BEGIN
        DELETE FROM search_fts WHERE kind = 'person' AND workspace_id = OLD.workspace_id AND entity_id = OLD.user_id;
      END;

      CREATE TRIGGER search_users_au AFTER UPDATE OF name, title, status_text, email, avatar_color ON users BEGIN
        DELETE FROM search_fts WHERE kind = 'person' AND entity_id = NEW.id;
        INSERT INTO search_fts SELECT * FROM search_person_documents WHERE entity_id = NEW.id;
      END;

      CREATE TRIGGER search_users_ad AFTER DELETE ON users BEGIN
        DELETE FROM search_fts WHERE kind = 'person' AND entity_id = OLD.id;
      END;

      CREATE TRIGGER search_channels_ad AFTER DELETE ON channels BEGIN
        DELETE FROM search_fts WHERE channel_id = OLD.id;
      END;

      INSERT INTO search_fts SELECT * FROM search_message_documents;
      INSERT INTO search_fts SELECT * FROM search_topic_documents;
      INSERT INTO search_fts SELECT * FROM search_note_documents;
      INSERT INTO search_fts SELECT * FROM search_list_documents;
      INSERT INTO search_fts SELECT * FROM search_person_documents;
    `,
  },
  {
    version: 8,
    sql: `
      CREATE TABLE automation_rules (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL REFERENCES users(id),
        updated_by TEXT REFERENCES users(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        trigger_type TEXT NOT NULL,
        trigger_config TEXT NOT NULL DEFAULT '{}',
        actions TEXT NOT NULL DEFAULT '[]',
        last_fired_at TEXT,
        last_schedule_key TEXT
      );
      CREATE INDEX idx_automation_rules_workspace
        ON automation_rules(workspace_id, updated_at DESC);

      CREATE TABLE automation_runs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        rule_id TEXT NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
        rule_name TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('success', 'partial', 'failed', 'skipped')),
        trigger_summary TEXT NOT NULL DEFAULT '',
        trigger_data TEXT NOT NULL DEFAULT '{}',
        steps TEXT NOT NULL DEFAULT '[]',
        error TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL
      );
      CREATE INDEX idx_automation_runs_rule
        ON automation_runs(rule_id, started_at DESC);
      CREATE INDEX idx_automation_runs_workspace
        ON automation_runs(workspace_id, started_at DESC);

      CREATE TABLE automation_audit (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        rule_id TEXT,
        actor_id TEXT REFERENCES users(id),
        type TEXT NOT NULL,
        summary TEXT NOT NULL,
        data TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_automation_audit_workspace
        ON automation_audit(workspace_id, created_at DESC);
    `,
  },
  {
    version: 9,
    sql: `
      ALTER TABLE users ADD COLUMN dnd_until TEXT;

      CREATE TABLE notification_preferences (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        mode TEXT NOT NULL DEFAULT 'mentions' CHECK (mode IN ('all', 'mentions', 'none')),
        quiet_enabled INTEGER NOT NULL DEFAULT 0,
        quiet_start TEXT NOT NULL DEFAULT '22:00',
        quiet_end TEXT NOT NULL DEFAULT '08:00',
        timezone TEXT NOT NULL DEFAULT 'UTC',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, user_id)
      );

      CREATE TABLE notification_keywords (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        normalized TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (workspace_id, user_id, normalized)
      );
      CREATE INDEX idx_notification_keywords_owner
        ON notification_keywords(workspace_id, user_id, created_at ASC);

      CREATE TABLE notification_overrides (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        scope_type TEXT NOT NULL CHECK (scope_type IN ('channel', 'topic')),
        scope_id TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('all', 'mentions', 'muted')),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, user_id, scope_type, scope_id)
      );

      CREATE TABLE notifications (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
        message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
        parent_id TEXT,
        topic_id TEXT,
        kind TEXT NOT NULL CHECK (kind IN ('mention', 'thread', 'keyword', 'channel', 'dm')),
        author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        author_name TEXT NOT NULL DEFAULT '',
        channel_name TEXT NOT NULL DEFAULT '',
        snippet TEXT NOT NULL DEFAULT '',
        keyword TEXT,
        seq INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        read_at TEXT
      );
      CREATE INDEX idx_notifications_owner
        ON notifications(workspace_id, user_id, created_at DESC);
      CREATE INDEX idx_notifications_unread
        ON notifications(workspace_id, user_id, read_at);
    `,
  },
  {
    version: 10,
    sql: `
      ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';
      ALTER TABLE users ADD COLUMN avatar_key TEXT;
      ALTER TABLE users ADD COLUMN avatar_mime TEXT;
      ALTER TABLE users ADD COLUMN avatar_updated_at TEXT;
      ALTER TABLE users ADD COLUMN status_expires_at TEXT;

      ALTER TABLE workspaces ADD COLUMN color TEXT NOT NULL DEFAULT '#2f8f7a';
      ALTER TABLE workspaces ADD COLUMN allow_member_channel_creation INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE workspaces ADD COLUMN icon_key TEXT;
      ALTER TABLE workspaces ADD COLUMN icon_mime TEXT;
      ALTER TABLE workspaces ADD COLUMN icon_updated_at TEXT;
      ALTER TABLE workspaces ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
      UPDATE workspaces SET updated_at = created_at WHERE updated_at = '';

      ALTER TABLE workspace_members ADD COLUMN suspended_at TEXT;
      ALTER TABLE workspace_members ADD COLUMN suspended_by TEXT;

      ALTER TABLE channels ADD COLUMN archived_at TEXT;
      ALTER TABLE channels ADD COLUMN archived_by TEXT;

      CREATE TABLE workspace_invites (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        code TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL DEFAULT '',
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        expires_at TEXT,
        max_uses INTEGER,
        uses INTEGER NOT NULL DEFAULT 0,
        revoked_at TEXT,
        revoked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );
      CREATE INDEX idx_workspace_invites_workspace
        ON workspace_invites(workspace_id, created_at DESC);

      CREATE TABLE workspace_audit (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        actor_name TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL,
        summary TEXT NOT NULL,
        data TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_workspace_audit_workspace
        ON workspace_audit(workspace_id, created_at DESC);

      CREATE TABLE channel_favorites (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, channel_id)
      );
      CREATE INDEX idx_channel_favorites_owner
        ON channel_favorites(workspace_id, user_id, position);

      CREATE TABLE custom_emojis (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        normalized TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        file_key TEXT NOT NULL,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        UNIQUE (workspace_id, normalized)
      );
      CREATE INDEX idx_custom_emojis_workspace
        ON custom_emojis(workspace_id, normalized);

      INSERT INTO workspace_invites
        (id, workspace_id, code, label, created_by, expires_at, max_uses, uses, revoked_at, revoked_by, created_at, last_used_at)
      SELECT lower(hex(randomblob(16))), id, invite_code, 'Enlace general', created_by,
             NULL, NULL, 0, NULL, NULL, created_at, NULL
      FROM workspaces;
    `,
  },
  {
    version: 11,
    sql: `
      CREATE TABLE backup_runs (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('manual', 'automatic')),
        status TEXT NOT NULL CHECK (status IN ('success', 'error')),
        backup_name TEXT,
        created_at TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        triggered_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        triggered_by_name TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX idx_backup_runs_created ON backup_runs(created_at DESC);
    `,
  },
  {
    version: 12,
    sql: `
      ALTER TABLE channels ADD COLUMN dm_group INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE channels ADD COLUMN dm_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE channels ADD COLUMN dm_color TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    version: 13,
    sql: `
      CREATE TABLE drafts (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        thread_id TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, channel_id, thread_id)
      );
      CREATE INDEX idx_drafts_workspace_user ON drafts(workspace_id, user_id);
    `,
  },
  {
    version: 14,
    sql: `
      ALTER TABLE users ADD COLUMN appearance_theme TEXT NOT NULL DEFAULT 'system';
      ALTER TABLE users ADD COLUMN appearance_accent TEXT NOT NULL DEFAULT 'coral';
      ALTER TABLE users ADD COLUMN appearance_density TEXT NOT NULL DEFAULT 'comfortable';
      ALTER TABLE users ADD COLUMN appearance_chat_font TEXT NOT NULL DEFAULT 'medium';
    `,
  },
  {
    version: 15,
    sql: `
      ALTER TABLE channels ADD COLUMN color TEXT NOT NULL DEFAULT '';

      CREATE TABLE creation_templates (
        id TEXT PRIMARY KEY,
        workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('workspace', 'channel')),
        scope TEXT NOT NULL CHECK (scope IN ('workspace', 'user')),
        owner_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        data TEXT NOT NULL,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK (
          (scope = 'workspace' AND workspace_id IS NOT NULL AND owner_user_id IS NULL)
          OR (scope = 'user' AND owner_user_id IS NOT NULL AND workspace_id IS NULL)
        )
      );
      CREATE INDEX idx_creation_templates_workspace
        ON creation_templates(workspace_id, kind, scope);
      CREATE INDEX idx_creation_templates_owner
        ON creation_templates(owner_user_id, kind);
      CREATE UNIQUE INDEX idx_creation_templates_workspace_name
        ON creation_templates(workspace_id, kind, lower(name))
        WHERE scope = 'workspace';
      CREATE UNIQUE INDEX idx_creation_templates_user_name
        ON creation_templates(owner_user_id, kind, lower(name))
        WHERE scope = 'user';
    `,
  },
  {
    version: 16,
    sql: `
      ALTER TABLE notification_preferences
        ADD COLUMN quiet_days TEXT NOT NULL DEFAULT '1,2,3,4,5,6,7';
      ALTER TABLE notification_preferences
        ADD COLUMN sound_enabled INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE notification_preferences
        ADD COLUMN muted_agents TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE notifications
        ADD COLUMN broadcast TEXT CHECK (broadcast IN ('here', 'channel'));
    `,
  },
  {
    version: 17,
    sql: `
      CREATE TABLE workspace_roles (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#2f8f7a',
        permissions TEXT NOT NULL DEFAULT '[]',
        builtin_key TEXT CHECK (builtin_key IN ('owner', 'admin', 'member')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_workspace_roles_workspace ON workspace_roles(workspace_id);
      CREATE UNIQUE INDEX idx_workspace_roles_builtin
        ON workspace_roles(workspace_id, builtin_key)
        WHERE builtin_key IS NOT NULL;
      CREATE UNIQUE INDEX idx_workspace_roles_name
        ON workspace_roles(workspace_id, lower(name));

      INSERT INTO workspace_roles
        (id, workspace_id, name, color, permissions, builtin_key, created_at, updated_at)
      SELECT
        'role-' || w.id || '-owner', w.id, 'Propietario', '#2f8f7a',
        '["manageChannels","manageMembers","removeMembers","createInvites","manageAgents","moderateMessages","viewAudit","useCalls"]',
        'owner', w.created_at, w.created_at
      FROM workspaces w;
      INSERT INTO workspace_roles
        (id, workspace_id, name, color, permissions, builtin_key, created_at, updated_at)
      SELECT
        'role-' || w.id || '-admin', w.id, 'Administrador', '#5b7fc7',
        '["manageChannels","manageMembers","removeMembers","createInvites","manageAgents","moderateMessages","viewAudit","useCalls"]',
        'admin', w.created_at, w.created_at
      FROM workspaces w;
      INSERT INTO workspace_roles
        (id, workspace_id, name, color, permissions, builtin_key, created_at, updated_at)
      SELECT
        'role-' || w.id || '-member', w.id, 'Miembro', '#6b7280', '["useCalls"]',
        'member', w.created_at, w.created_at
      FROM workspaces w;

      CREATE TABLE workspace_member_roles (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_id TEXT NOT NULL REFERENCES workspace_roles(id) ON DELETE CASCADE,
        assigned_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, user_id, role_id)
      );
      CREATE INDEX idx_workspace_member_roles_user ON workspace_member_roles(user_id);
      CREATE INDEX idx_workspace_member_roles_role ON workspace_member_roles(role_id);

      INSERT OR IGNORE INTO workspace_member_roles (workspace_id, user_id, role_id, assigned_at)
      SELECT wm.workspace_id, wm.user_id, wr.id, wm.joined_at
      FROM workspace_members wm
      JOIN workspace_roles wr
        ON wr.workspace_id = wm.workspace_id AND wr.builtin_key = wm.role;

      ALTER TABLE channels ADD COLUMN permission_overrides TEXT NOT NULL DEFAULT '{}';

      CREATE TABLE channel_access_roles (
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        role_id TEXT NOT NULL REFERENCES workspace_roles(id) ON DELETE CASCADE,
        PRIMARY KEY (channel_id, role_id)
      );
      CREATE TABLE channel_access_users (
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (channel_id, user_id)
      );
      INSERT OR IGNORE INTO channel_access_users (channel_id, user_id)
      SELECT cm.channel_id, cm.user_id
      FROM channel_members cm
      JOIN channels c ON c.id = cm.channel_id
      WHERE c.kind = 'private';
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
