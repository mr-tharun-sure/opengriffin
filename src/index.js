// ══════════════════════════════════════════
// OpenGriffin — HTTP Server
// Serves the landing page, waitlist API,
// and Stripe webhook. No Telegram required.
// ══════════════════════════════════════════

import 'dotenv/config';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { extname, resolve, sep } from 'path';
import { Memory } from './memory.js';
import { Billing, TOPUP_CREDITS } from './billing.js';

// ── Initialize modules ────────────────────
const memory = new Memory();
await memory.init(process.env.DATABASE_URL);

const billing = new Billing(memory);

// ── HTTP server ───────────────────────────
const STATIC_ROOT = new URL('..', import.meta.url).pathname;
// Only the public site is served: top-level .html pages and /fonts/*.
// Source (src/), data/, supabase/, node_modules/ and dotfiles are never
// served, and the resolved path must stay inside STATIC_ROOT ("..", %2e%2e).
const ROOT = resolve(STATIC_ROOT);
function publicFile(rawUrl) {
  let urlPath;
  try { urlPath = decodeURIComponent(rawUrl.split('?')[0]); } catch { return null; }
  if (urlPath === '/') urlPath = '/index.html';
  if (urlPath.includes('\0') || urlPath.includes('\\')) return null;
  const filePath = resolve(ROOT, '.' + urlPath);
  if (!filePath.startsWith(ROOT + sep)) return null;
  const rel = filePath.slice(ROOT.length + 1).split(sep);
  if (rel.some(part => part.startsWith('.'))) return null;
  const topLevelPage = rel.length === 1 && rel[0].endsWith('.html');
  const font = rel.length === 2 && rel[0] === 'fonts';
  return topLevelPage || font ? filePath : null;
}

const MIME = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

const httpServer = createServer(async (req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };

  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors); res.end(); return;
  }

  // POST /waitlist
  if (req.method === 'POST' && req.url === '/waitlist') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', async () => {
      try {
        const { name, email } = JSON.parse(Buffer.concat(chunks).toString());
        if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          res.writeHead(400, { 'Content-Type': 'application/json', ...cors });
          res.end(JSON.stringify({ error: 'Valid name and email required' })); return;
        }
        const result = await memory.addToWaitlist(name, email);
        if (result.duplicate) {
          res.writeHead(200, { 'Content-Type': 'application/json', ...cors });
          res.end(JSON.stringify({ ok: true, duplicate: true })); return;
        }
        console.log(`   📬 Waitlist: ${name} <${email}>`);
        res.writeHead(200, { 'Content-Type': 'application/json', ...cors });
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        console.error('Waitlist error:', err.message);
        res.writeHead(500, { 'Content-Type': 'application/json', ...cors });
        res.end(JSON.stringify({ error: 'Server error' }));
      }
    });
    return;
  }

  // POST /webhook (Stripe)
  if (req.method === 'POST' && req.url === '/webhook' && billing.enabled) {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', async () => {
      const rawBody = Buffer.concat(chunks);
      const signature = req.headers['stripe-signature'];
      try {
        await billing.handleWebhook(rawBody, signature);
        res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok');
      } catch (err) {
        console.error('Webhook error:', err.message);
        res.writeHead(400, { 'Content-Type': 'text/plain' }); res.end(err.message);
      }
    });
    return;
  }

  // Static file serving
  if (req.method === 'GET') {
    const filePath = publicFile(req.url);
    const ext = filePath ? extname(filePath) : '';
    if (filePath && existsSync(filePath) && MIME[ext]) {
      res.writeHead(200, { 'Content-Type': MIME[ext] });
      res.end(readFileSync(filePath));
      return;
    }
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log('');
  console.log('🦁 ══════════════════════════════════════');
  console.log('   OpenGriffin');
  console.log('   ══════════════════════════════════════');
  console.log('');
  console.log(`   🌐 http://localhost:${PORT}`);
  console.log(`   📂 Database: Supabase (Postgres)`);
  console.log(`   💳 Billing:  ${billing.enabled ? 'Stripe enabled' : 'disabled (no STRIPE_SECRET_KEY)'}`);
  console.log('');
  console.log('   🟢 OpenGriffin is live.');
  console.log('');
});

// ── Graceful shutdown ─────────────────────
const shutdown = async () => {
  httpServer.close();
  await memory.close().catch(() => {});
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
