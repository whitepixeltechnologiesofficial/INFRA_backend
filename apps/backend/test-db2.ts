import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

const { Pool } = pg;
const pool = new Pool({
  host: 'localhost',
  port: 5432,
  user: 'postgres',
  password: 'postgres',
  database: 'postgres',
});

const db = drizzle(pool);

async function main() {
  try {
    const r = await pool.query('SELECT 1');
    console.log('DB OK:', r.rows);
    
    const dbs = await pool.query("SELECT datname FROM pg_database WHERE datistemplate = false");
    console.log('Databases:', dbs.rows.map(r => r.datname));
  } catch(e) {
    console.error('DB ERROR:', e.message);
    console.error(e);
  } finally {
    await pool.end();
  }
}

main();