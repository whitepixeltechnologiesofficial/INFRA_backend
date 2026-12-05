const pg = require('pg');

const pool = new pg.Pool({ 
  connectionString: 'postgresql://postgres:Wh1tePixel_T3chn0l0gies@db.ukmsgzvkvcsbhtlmvswr.supabase.co:6543/postgres?sslmode=require&uselibpqcompat=true', 
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000 
});

pool.query('SELECT 1')
  .then(r => { console.log('Supabase Pooler OK:', r.rows); pool.end(); })
  .catch(e => { console.error('Supabase Pooler ERR:', e.message); pool.end(); });