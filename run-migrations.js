const pg = require('pg');
const fs = require('fs');
const path = require('path');

const pool = new pg.Pool({ 
  connectionString: 'postgres://postgres:postgres@localhost:5432/wpt_rebuild_check', 
  connectionTimeoutMillis: 5000 
});

const migrationsDir = 'C:\\Team Beta\\apps\\backend\\src\\db\\migrations';

async function runMigrations() {
  const files = fs.readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort();
  
  for (const file of files) {
    const filePath = path.join(migrationsDir, file);
    const sql = fs.readFileSync(filePath, 'utf8');
    
    try {
      await pool.query(sql);
      console.log(`OK: ${file}`);
    } catch (e) {
      console.error(`FAIL: ${file} - ${e.message}`);
    }
  }
  
  await pool.end();
}

runMigrations();