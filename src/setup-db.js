// ══════════════════════════════════════════
// OpenGriffin — Supabase Setup Helper
// Run: npm run setup-db
// ══════════════════════════════════════════

import 'dotenv/config';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { join, dirname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const schemaPath = join(__dirname, '..', 'supabase', 'schema.sql');

console.log('');
console.log('🦁 OpenGriffin — Supabase Setup');
console.log('');
console.log('   1. Create a project at https://supabase.com');
console.log('   2. In the SQL Editor, run the contents of supabase/schema.sql');
console.log('   3. Copy the Connection string (URI) from:');
console.log('      Project Settings → Database → Connection string');
console.log('   4. Add DATABASE_URL to your .env file:');
console.log('      DATABASE_URL=postgresql://postgres:PASSWORD@db.PROJECT.supabase.co:5432/postgres');
console.log('');
console.log(`   Schema file: ${schemaPath}`);
console.log('');

try {
  const schema = readFileSync(schemaPath, 'utf8');
  const lines = schema.split('\n').slice(0, 12);
  console.log('   Schema preview:');
  lines.forEach(l => console.log('   │ ' + l));
  console.log('   │ ...');
} catch (err) {
  console.log('   ⚠️  Schema file not found. Check the repo layout.');
}

console.log('');
console.log('   Once DATABASE_URL is set, run: npm start');
console.log('');
