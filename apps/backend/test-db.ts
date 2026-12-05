import { getDb } from './src/db/index.js';
import { sql } from 'drizzle-orm';

const db = getDb();
try {
  const r = await db.execute(sql`SELECT 1`);
  console.log('DB OK:', r);
} catch(e) {
  console.error('DB ERROR:', e.message);
}