const pg = require('pg');
const pool = new pg.Pool({ connectionString: 'postgres://postgres:postgres@localhost:5432/postgres', connectionTimeoutMillis: 5000 });
pool.query("SELECT datname FROM pg_database WHERE datistemplate = false")
  .then(r => { console.log('DBs:', r.rows.map(x => x.datname).join(', ')); pool.end(); })
  .catch(e => { console.error('ERR:', e.message); pool.end(); });