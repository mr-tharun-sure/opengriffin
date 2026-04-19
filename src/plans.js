// ══════════════════════════════════════════
// OpenGriffin — Plans & Usage Tracking
// Word-based tiers inspired by Magai.
// ══════════════════════════════════════════

export const PLANS = {
  trial: {
    name: 'Free Trial',
    price: 0,
    wordLimit: 10000,
    durationHours: 24,
    description: '24-hour full access',
  },
  starter: {
    name: 'Starter',
    price: 19,
    wordLimit: 100000,
    durationHours: null,
    description: '100K words/month',
  },
  pro: {
    name: 'Pro',
    price: 39,
    wordLimit: 500000,
    durationHours: null,
    description: '500K words/month',
  },
  agency: {
    name: 'Agency',
    price: 79,
    wordLimit: 2000000,
    durationHours: null,
    description: '2M words/month',
  },
};

export function getPlan(planId) {
  return PLANS[planId] || PLANS['starter'];
}

export function listPlans() {
  return Object.entries(PLANS).map(([id, p]) => ({ id, ...p }));
}

export function formatWords(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return Math.floor(n).toLocaleString();
  return String(Math.floor(n));
}

export class UsageTracker {
  constructor(memory) {
    this.memory = memory;
  }

  async record(userId, modelKey, rawWords, billableWords, multiplier) {
    await this.memory._query(
      `INSERT INTO usage (user_id, model_key, raw_words, billable_words, multiplier)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, modelKey, rawWords, billableWords, multiplier]
    );
  }

  async getMonthlyUsage(userId) {
    const row = await this.memory._queryOne(
      `SELECT COALESCE(SUM(billable_words), 0)::int AS total FROM usage
       WHERE user_id = $1 AND created_at >= date_trunc('month', NOW())`,
      [userId]
    );
    return row?.total ?? 0;
  }

  async getDailyUsage(userId) {
    const row = await this.memory._queryOne(
      `SELECT COALESCE(SUM(billable_words), 0)::int AS total FROM usage
       WHERE user_id = $1 AND created_at >= date_trunc('day', NOW())`,
      [userId]
    );
    return row?.total ?? 0;
  }

  async getUsageByModel(userId) {
    return this.memory._query(
      `SELECT model_key,
              SUM(raw_words)::int AS raw,
              SUM(billable_words)::int AS billed,
              COUNT(*)::int AS calls
       FROM usage
       WHERE user_id = $1 AND created_at >= date_trunc('month', NOW())
       GROUP BY model_key ORDER BY billed DESC`,
      [userId]
    );
  }

  async checkLimit(userId, planId) {
    const plan = getPlan(planId);
    const used = await this.getMonthlyUsage(userId);
    const remaining = Math.max(0, plan.wordLimit - used);
    const pct = Math.min(100, Math.round((used / plan.wordLimit) * 100));
    return {
      used,
      limit: plan.wordLimit,
      remaining,
      percent: pct,
      exceeded: used >= plan.wordLimit,
    };
  }

  async getUsageReport(userId, planId) {
    const { used, limit, remaining, percent, exceeded } = await this.checkLimit(userId, planId);
    const plan = getPlan(planId);
    const byModel = await this.getUsageByModel(userId);

    let report = `📊 **Usage Report — ${plan.name} Plan**\n\n`;
    report += `Words used: **${formatWords(used)}** / ${formatWords(limit)} (${percent}%)\n`;
    report += `Remaining: **${formatWords(remaining)}**\n`;

    if (byModel.length > 0) {
      report += `\n**By model:**\n`;
      for (const m of byModel) {
        report += `  ${m.model_key}: ${formatWords(m.raw)} raw → ${formatWords(m.billed)} billed (${m.calls} calls)\n`;
      }
    }

    if (exceeded) {
      report += `\n⚠️ You've reached your monthly limit. Upgrade your plan or wait for the next billing cycle.`;
    } else if (percent >= 80) {
      report += `\n⚡ You're at ${percent}% of your limit. Consider upgrading soon.`;
    }

    return report;
  }
}
