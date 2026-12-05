import { getDb } from './src/db/index.js';

async function main() {
  const db = getDb();
  try {
    await db.execute('ALTER TABLE contact_hashes ADD COLUMN IF NOT EXISTS contact_name TEXT');
    console.log('Column added');
    const result = await db.execute("SELECT column_name FROM information_schema.columns WHERE table_name = 'contact_hashes'");
    console.log('Columns:', result.rows.map(r => r.column_name).join(', '));
  } catch (e) {
    console.log('Error:', e.message);
  }
}

main();