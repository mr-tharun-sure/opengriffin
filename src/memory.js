// ══════════════════════════════════════════
// OpenGriffin — Memory Module (Supabase/PostgreSQL)
// Persistent memory backed by Supabase.
// AES-256 encryption at rest via Supabase.
// ══════════════════════════════════════════

import pg from 'pg';
import { randomBytes } from 'crypto';

const { Pool } = pg;

export class Memory {
  constructor() {
    this.pool = null;
  }

  async init(connectionString) {
    if (!connectionString) throw new Error('DATABASE_URL is required. See .env.example.');
    this.pool = new Pool({
      connectionString,
      ssl: { rejectUnauthorized: false },
      max: 10,
    });
    const client = await this.pool.connect();
    client.release();
    return this;
  }

  close() {
    return this.pool?.end();
  }

  _uid() {
    return randomBytes(8).toString('hex');
  }

  async _query(sql, params = []) {
    const { rows } = await this.pool.query(sql, params);
    return rows;
  }

  async _queryOne(sql, params = []) {
    const rows = await this._query(sql, params);
    return rows[0] || null;
  }

  async _count(sql, params = []) {
    const row = await this._queryOne(sql, params);
    return row ? Number(Object.values(row)[0]) : 0;
  }

  // ── Waitlist ──────────────────────────────

  async addToWaitlist(name, email) {
    try {
      await this._query(
        `INSERT INTO waitlist (name, email) VALUES ($1, $2)`,
        [name.trim(), email.trim().toLowerCase()]
      );
      return { ok: true };
    } catch (err) {
      if (err.code === '23505') return { ok: false, duplicate: true };
      throw err;
    }
  }

  async getWaitlist() {
    return this._query(`SELECT name, email, created_at FROM waitlist ORDER BY created_at DESC`);
  }

  // ── Conversations ─────────────────────────

  async saveMessage(userId, agentId, role, content, tokensUsed = 0) {
    await this._query(
      `INSERT INTO conversations (id, user_id, agent_id, role, content, tokens_used)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [this._uid(), userId, agentId, role, content, tokensUsed]
    );
  }

  async getRecentMessages(userId, agentId, limit = 20) {
    const rows = await this._query(
      `SELECT role, content, created_at FROM conversations
       WHERE user_id = $1 AND agent_id = $2
       ORDER BY created_at DESC LIMIT $3`,
      [userId, agentId, limit]
    );
    return rows.reverse();
  }

  async getConversationHistory(userId, agentId, limit = 20) {
    const msgs = await this.getRecentMessages(userId, agentId, limit);
    return msgs.map(m => ({ role: m.role, content: m.content }));
  }

  async clearConversations(userId) {
    await this._query(`DELETE FROM conversations WHERE user_id = $1`, [userId]);
  }

  // ── Agent Memory ──────────────────────────

  async remember(userId, agentId, key, value, category = 'general', source = 'conversation') {
    await this._query(
      `INSERT INTO agent_memory (id, user_id, agent_id, category, key, value, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id, agent_id, key) DO UPDATE SET
         value = EXCLUDED.value, source = EXCLUDED.source, updated_at = NOW()`,
      [this._uid(), userId, agentId, category, key, value, source]
    );
  }

  async recall(userId, agentId, key) {
    const row = await this._queryOne(
      `SELECT value FROM agent_memory WHERE user_id = $1 AND agent_id = $2 AND key = $3`,
      [userId, agentId, key]
    );
    return row?.value ?? null;
  }

  async recallAll(userId, agentId, category = null) {
    if (category) {
      return this._query(
        `SELECT key, value, category, updated_at FROM agent_memory
         WHERE user_id = $1 AND agent_id = $2 AND category = $3
         ORDER BY updated_at DESC`,
        [userId, agentId, category]
      );
    }
    return this._query(
      `SELECT key, value, category, updated_at FROM agent_memory
       WHERE user_id = $1 AND agent_id = $2
       ORDER BY category, updated_at DESC`,
      [userId, agentId]
    );
  }

  async forget(userId, agentId, key) {
    await this._query(
      `DELETE FROM agent_memory WHERE user_id = $1 AND agent_id = $2 AND key = $3`,
      [userId, agentId, key]
    );
  }

  // ── Tasks ─────────────────────────────────

  async createTask(userId, agentId, title, description = '', options = {}) {
    const id = this._uid();
    await this._query(
      `INSERT INTO tasks (id, user_id, agent_id, title, description, priority, due_at, cron_expression)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, userId, agentId, title, description, options.priority ?? 3, options.dueAt ?? null, options.cron ?? null]
    );
    return id;
  }

  async completeTask(taskId, result = '') {
    await this._query(
      `UPDATE tasks SET status = 'done', result = $1, completed_at = NOW() WHERE id = $2`,
      [result, taskId]
    );
  }

  async getPendingTasks(userId, agentId = null) {
    if (agentId) {
      return this._query(
        `SELECT * FROM tasks
         WHERE user_id = $1 AND agent_id = $2 AND status IN ('pending', 'in_progress')
         ORDER BY priority ASC, created_at ASC`,
        [userId, agentId]
      );
    }
    return this._query(
      `SELECT * FROM tasks
       WHERE user_id = $1 AND status IN ('pending', 'in_progress')
       ORDER BY priority ASC, created_at ASC`,
      [userId]
    );
  }

  // ── Audit ─────────────────────────────────

  async log(userId, agentId, action, details = '') {
    await this._query(
      `INSERT INTO audit_log (user_id, agent_id, action, details) VALUES ($1, $2, $3, $4)`,
      [userId, agentId, action, details]
    );
  }

  // ── Stats ─────────────────────────────────

  async getStats(userId) {
    const [messages, memories, tasksDone, tasksPending] = await Promise.all([
      this._count(`SELECT COUNT(*) FROM conversations WHERE user_id = $1`, [userId]),
      this._count(`SELECT COUNT(*) FROM agent_memory WHERE user_id = $1`, [userId]),
      this._count(`SELECT COUNT(*) FROM tasks WHERE user_id = $1 AND status = 'done'`, [userId]),
      this._count(`SELECT COUNT(*) FROM tasks WHERE user_id = $1 AND status IN ('pending', 'in_progress')`, [userId]),
    ]);
    return { messages, memories, tasksDone, tasksPending };
  }

  // ── Distinct Users ────────────────────────

  async getDistinctUsers() {
    const rows = await this._query(`SELECT DISTINCT user_id FROM conversations`);
    return rows.map(r => r.user_id);
  }
}
