const pg = require('pg');
const pool = new pg.Pool({ connectionString: 'postgres://postgres:postgres@localhost:5432/wpt_rebuild_check', connectionTimeoutMillis: 5000 });
pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1")
  .then(r => { console.log('Tables:', r.rows.map(x => x.tablename).join(', ') || '(none)'); pool.end(); })
  .catch(e => { console.error('ERR:', e.message); pool.end(); });