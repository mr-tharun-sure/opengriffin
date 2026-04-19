// ══════════════════════════════════════════
// OpenGriffin — View Waitlist Entries
// Run: node src/list-waitlist.js
// ══════════════════════════════════════════

import 'dotenv/config';
import { Memory } from './memory.js';

const memory = new Memory();
await memory.init(process.env.DB_PATH || './data/opengriffin.db');

const entries = memory.getWaitlist();

if (entries.length === 0) {
  console.log('\n📭 No waitlist entries yet.\n');
} else {
  console.log(`\n📬 Waitlist — ${entries.length} sign-up${entries.length === 1 ? '' : 's'}\n`);
  console.log('  #   Name                  Email                          Signed up');
  console.log('  ─── ───────────────────── ────────────────────────────── ───────────────────');
  entries.forEach((e, i) => {
    const num   = String(i + 1).padStart(3);
    const name  = e.name.padEnd(21).slice(0, 21);
    const email = e.email.padEnd(30).slice(0, 30);
    console.log(`  ${num} ${name} ${email} ${e.created_at}`);
  });
  console.log('');
}

memory.close();
