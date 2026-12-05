const pg = require('pg');
const fs = require('fs');

const ca = fs.readFileSync('C:/Team Beta/apps/backend/certs/prod-ca-2021.crt');

const pool = new pg.Pool({ 
  connectionString: 'postgresql://postgres:Wh1tePixel_T3chn0l0gies@db.ukmsgzvkvcsbhtlmvswr.supabase.co:5432/postgres?sslmode=require', 
  ssl: { ca, rejectUnauthorized: true },
  connectionTimeoutMillis: 15000 
});

pool.query('SELECT 1')
  .then(r => { console.log('Supabase OK:', r.rows); pool.end(); })
  .catch(e => { console.error('Supabase ERR:', e.message); pool.end(); });