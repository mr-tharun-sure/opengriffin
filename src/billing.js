// ══════════════════════════════════════════
// OpenGriffin — Billing (Stripe)
// Subscriptions, top-ups, customer portal.
// ══════════════════════════════════════════

import Stripe from 'stripe';

const BASE_URL = (process.env.BASE_URL || 'https://opengriffin.com').replace(/\/$/, '');

const PLAN_PRICE_IDS = {
  starter: process.env.STRIPE_PRICE_STARTER || '',
  pro:     process.env.STRIPE_PRICE_PRO     || '',
  agency:  process.env.STRIPE_PRICE_AGENCY  || '',
};

const TOPUP_CREDITS = {
  5:  25000,
  10: 55000,
  20: 120000,
};

export class Billing {
  constructor(memory) {
    this.memory = memory;
    if (!process.env.STRIPE_SECRET_KEY) {
      console.warn('⚠️  STRIPE_SECRET_KEY not set — billing disabled');
      this.stripe = null;
    } else {
      this.stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    }
  }

  get enabled() { return !!this.stripe; }

  // ── Customer management ──────────────────

  async getOrCreateCustomer(userId, email, name) {
    const row = await this.memory._queryOne(
      'SELECT stripe_customer_id FROM billing WHERE user_id = $1', [userId]
    );
    if (row?.stripe_customer_id) return row.stripe_customer_id;

    const customer = await this.stripe.customers.create({
      email,
      name,
      metadata: { user_id: userId },
    });

    await this.memory._query(
      `INSERT INTO billing (user_id, stripe_customer_id, plan_id)
       VALUES ($1, $2, 'trial')
       ON CONFLICT (user_id) DO UPDATE SET stripe_customer_id = EXCLUDED.stripe_customer_id`,
      [userId, customer.id]
    );

    return customer.id;
  }

  // ── Subscription management ──────────────

  async createCheckoutSession(userId, planId, successUrl, cancelUrl) {
    if (!this.enabled) throw new Error('Billing not configured');

    const priceId = PLAN_PRICE_IDS[planId];
    if (!priceId) throw new Error(`No Stripe price for plan: ${planId}`);

    const customerId = await this._getCustomerId(userId);

    const session = await this.stripe.checkout.sessions.create({
      customer: customerId || undefined,
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: successUrl || `${BASE_URL}/success.html`,
      cancel_url: cancelUrl || `${BASE_URL}/cancel.html`,
      metadata: { user_id: userId, plan_id: planId },
    });

    return session.url;
  }

  async createPortalSession(userId) {
    if (!this.enabled) throw new Error('Billing not configured');

    const customerId = await this._getCustomerId(userId);
    if (!customerId) throw new Error('No billing account found. Subscribe first.');

    const session = await this.stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: BASE_URL,
    });

    return session.url;
  }

  // ── Top-ups ──────────────────────────────

  async createTopupSession(userId, amount) {
    if (!this.enabled) throw new Error('Billing not configured');
    if (![5, 10, 20].includes(amount)) throw new Error('Top-up must be $5, $10, or $20');

    const customerId = await this._getCustomerId(userId);
    const words = TOPUP_CREDITS[amount];

    const session = await this.stripe.checkout.sessions.create({
      customer: customerId || undefined,
      mode: 'payment',
      line_items: [{
        price_data: {
          currency: 'usd',
          product_data: {
            name: `OpenGriffin Top-Up — ${(words / 1000).toFixed(0)}K words`,
            description: `${words.toLocaleString()} additional words`,
          },
          unit_amount: amount * 100,
        },
        quantity: 1,
      }],
      success_url: `${BASE_URL}/topup-success.html`,
      cancel_url: `${BASE_URL}/cancel.html`,
      metadata: { user_id: userId, topup_words: String(words), amount: String(amount) },
    });

    return { url: session.url, words };
  }

  async creditTopup(userId, words) {
    await this.memory._query(
      `UPDATE billing SET topup_words = topup_words + $1, updated_at = NOW() WHERE user_id = $2`,
      [words, userId]
    );
  }

  async getTopupBalance(userId) {
    const row = await this.memory._queryOne(
      'SELECT topup_words FROM billing WHERE user_id = $1', [userId]
    );
    return row?.topup_words ?? 0;
  }

  async deductTopup(userId, words) {
    const balance = await this.getTopupBalance(userId);
    if (balance <= 0) return false;
    const deduct = Math.min(balance, words);
    await this.memory._query(
      'UPDATE billing SET topup_words = topup_words - $1, updated_at = NOW() WHERE user_id = $2',
      [deduct, userId]
    );
    return true;
  }

  // ── Plan management ──────────────────────

  async getUserPlan(userId) {
    const row = await this.memory._queryOne(
      'SELECT plan_id FROM billing WHERE user_id = $1', [userId]
    );
    return row?.plan_id ?? 'trial';
  }

  async setUserPlan(userId, planId, subscriptionId = null) {
    await this.memory._query(
      `INSERT INTO billing (user_id, plan_id, subscription_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET
         plan_id = $2, subscription_id = $3,
         cancelled_at = NULL, delete_after = NULL, updated_at = NOW()`,
      [userId, planId, subscriptionId]
    );
  }

  // ── Cancellation + data retention ────────

  async cancelSubscription(userId) {
    await this.memory._query(
      `UPDATE billing SET
         cancelled_at = NOW(),
         delete_after = NOW() + INTERVAL '7 days',
         updated_at = NOW()
       WHERE user_id = $1`,
      [userId]
    );
  }

  async getExpiredAccounts() {
    return this.memory._query(
      `SELECT user_id FROM billing
       WHERE delete_after IS NOT NULL AND delete_after <= NOW()`
    );
  }

  async deleteUserData(userId) {
    await Promise.all([
      this.memory._query('DELETE FROM conversations WHERE user_id = $1', [userId]),
      this.memory._query('DELETE FROM agent_memory WHERE user_id = $1', [userId]),
      this.memory._query('DELETE FROM tasks WHERE user_id = $1', [userId]),
      this.memory._query('DELETE FROM audit_log WHERE user_id = $1', [userId]),
      this.memory._query('DELETE FROM usage WHERE user_id = $1', [userId]),
      this.memory._query('DELETE FROM billing WHERE user_id = $1', [userId]),
    ]);
  }

  // ── Webhook handling ─────────────────────

  async handleWebhook(rawBody, signature) {
    if (!this.enabled) return;

    const event = this.stripe.webhooks.constructEvent(
      rawBody,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET
    );

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object;
        const userId = session.metadata?.user_id;
        if (!userId) break;

        if (session.mode === 'subscription') {
          const planId = session.metadata?.plan_id || 'starter';
          await this.setUserPlan(userId, planId, session.subscription);
          return { type: 'subscription', userId, planId };
        }

        if (session.mode === 'payment') {
          const words = parseInt(session.metadata?.topup_words || '0');
          if (words > 0) {
            await this.creditTopup(userId, words);
            return { type: 'topup', userId, words };
          }
        }
        break;
      }

      case 'customer.subscription.deleted': {
        const sub = event.data.object;
        const customer = await this.stripe.customers.retrieve(sub.customer);
        const userId = customer.metadata?.user_id;
        if (userId) {
          await this.cancelSubscription(userId);
          return { type: 'cancelled', userId };
        }
        break;
      }

      case 'customer.subscription.updated': {
        const sub = event.data.object;
        const customer = await this.stripe.customers.retrieve(sub.customer);
        const userId = customer.metadata?.user_id;
        if (userId && sub.status === 'active') {
          const priceId = sub.items.data[0]?.price?.id;
          const planId = Object.entries(PLAN_PRICE_IDS).find(([, v]) => v === priceId)?.[0];
          if (planId) await this.setUserPlan(userId, planId, sub.id);
          return { type: 'updated', userId, planId };
        }
        break;
      }
    }

    return null;
  }

  // ── Helpers ──────────────────────────────

  async _getCustomerId(userId) {
    const row = await this.memory._queryOne(
      'SELECT stripe_customer_id FROM billing WHERE user_id = $1', [userId]
    );
    return row?.stripe_customer_id || null;
  }
}

export { TOPUP_CREDITS };
