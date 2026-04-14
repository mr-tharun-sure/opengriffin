// ══════════════════════════════════════════
// OpenGriffin — One-Time Stripe Setup
// Creates products, prices, and webhook endpoint.
// Run: STRIPE_SECRET_KEY=sk_test_... node src/stripe-setup.js
// ══════════════════════════════════════════

import Stripe from 'stripe';

const key = process.env.STRIPE_SECRET_KEY;
if (!key || key.includes('YOUR_KEY')) {
  console.error('❌ Set STRIPE_SECRET_KEY before running:');
  console.error('   STRIPE_SECRET_KEY=sk_test_... node src/stripe-setup.js');
  process.exit(1);
}

const BASE_URL = process.env.BASE_URL;
if (!BASE_URL) {
  console.error('❌ Set BASE_URL before running:');
  console.error('   BASE_URL=https://yourdomain.com STRIPE_SECRET_KEY=sk_... node src/stripe-setup.js');
  process.exit(1);
}

const stripe = new Stripe(key);
const isLive = key.startsWith('sk_live_');

console.log('');
console.log('🦁 OpenGriffin — Stripe Setup');
console.log(`   Mode: ${isLive ? '🔴 LIVE' : '🟡 TEST'}`);
console.log(`   Base URL: ${BASE_URL}`);
console.log('');

// ── Plans to create ───────────────────────
const PLANS = [
  {
    id: 'starter',
    name: 'OpenGriffin Starter',
    description: '100K words/month — All 16+ models, image & video generation, 5 agents, persistent memory',
    price: 1900, // cents
  },
  {
    id: 'pro',
    name: 'OpenGriffin Pro',
    description: '500K words/month — Everything in Starter plus priority support, usage analytics, advanced scheduling',
    price: 3900,
  },
  {
    id: 'agency',
    name: 'OpenGriffin Agency',
    description: '2M words/month — Everything in Pro plus custom agent development, MCP integrations, dedicated Slack channel',
    price: 7900,
  },
];

// ── Webhook events to subscribe to ────────
const WEBHOOK_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.deleted',
  'customer.subscription.updated',
];

const results = {};

// ── Create products + prices ──────────────
console.log('── Creating products & prices ──────────────');
for (const plan of PLANS) {
  process.stdout.write(`   Creating ${plan.name}... `);

  // Check if product already exists
  const existing = await stripe.products.search({
    query: `name:'${plan.name}'`,
  }).catch(() => ({ data: [] }));

  let product;
  if (existing.data.length > 0) {
    product = existing.data[0];
    process.stdout.write(`(product exists: ${product.id}) `);
  } else {
    product = await stripe.products.create({
      name: plan.name,
      description: plan.description,
      metadata: { opengriffin_plan: plan.id },
    });
  }

  // Check if price already exists for this product
  const existingPrices = await stripe.prices.list({
    product: product.id,
    active: true,
    type: 'recurring',
  });

  let price;
  const matchingPrice = existingPrices.data.find(p => p.unit_amount === plan.price && p.currency === 'usd');
  if (matchingPrice) {
    price = matchingPrice;
    process.stdout.write(`(price exists: ${price.id})\n`);
  } else {
    price = await stripe.prices.create({
      product: product.id,
      unit_amount: plan.price,
      currency: 'usd',
      recurring: { interval: 'month' },
      metadata: { opengriffin_plan: plan.id },
    });
    process.stdout.write(`✅ price: ${price.id}\n`);
  }

  results[plan.id] = { productId: product.id, priceId: price.id };
}

// ── Create webhook endpoint ───────────────
console.log('');
console.log('── Creating webhook endpoint ────────────────');
const webhookUrl = `${BASE_URL}/webhook`;
process.stdout.write(`   Registering ${webhookUrl}... `);

// Check if webhook already exists
const existingWebhooks = await stripe.webhookEndpoints.list({ limit: 20 });
const existingWebhook = existingWebhooks.data.find(w => w.url === webhookUrl);

let webhook;
if (existingWebhook) {
  webhook = existingWebhook;
  process.stdout.write(`(already exists: ${webhook.id})\n`);
  console.log('   ⚠️  Cannot re-retrieve signing secret for existing webhooks.');
  console.log('   Go to Stripe Dashboard → Developers → Webhooks → click the endpoint → reveal secret.');
} else {
  webhook = await stripe.webhookEndpoints.create({
    url: webhookUrl,
    enabled_events: WEBHOOK_EVENTS,
    description: 'OpenGriffin — subscription and payment events',
  });
  process.stdout.write(`✅ ${webhook.id}\n`);
  console.log(`   Signing secret: ${webhook.secret}`);
}

// ── Print .env values ─────────────────────
console.log('');
console.log('══════════════════════════════════════════');
console.log('✅ Setup complete. Add these to your .env:');
console.log('══════════════════════════════════════════');
console.log('');
console.log(`STRIPE_SECRET_KEY=${key}`);
if (webhook.secret) {
  console.log(`STRIPE_WEBHOOK_SECRET=${webhook.secret}`);
} else {
  console.log(`STRIPE_WEBHOOK_SECRET=whsec_<get from Stripe dashboard>`);
}
console.log(`STRIPE_PRICE_STARTER=${results.starter.priceId}`);
console.log(`STRIPE_PRICE_PRO=${results.pro.priceId}`);
console.log(`STRIPE_PRICE_AGENCY=${results.agency.priceId}`);
console.log(`BASE_URL=${BASE_URL}`);
console.log('');
console.log('Products created:');
for (const [id, r] of Object.entries(results)) {
  console.log(`  ${id}: product=${r.productId}  price=${r.priceId}`);
}
console.log('');
