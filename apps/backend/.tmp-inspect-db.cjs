require("dotenv").config();
const pg = require("pg");

(async () => {
  const c = new pg.Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();

  const cols = await c.query(
    `select column_name, data_type from information_schema.columns where table_schema='public' and table_name='pending_messages' order by ordinal_position`
  );
  console.log("pending_messages columns:", cols.rows.map((r) => r.column_name).join(", "));

  const counts = await c.query(
    `select count(*)::int n, max(created_at) last from pending_messages`
  );
  console.log("pending count", counts.rows[0].n, counts.rows[0].last);

  const recent = await c.query(
    `select * from pending_messages order by created_at desc limit 3`
  );
  console.log("recent:", JSON.stringify(recent.rows, null, 2));

  const pairs = await c.query(
    `select u.id, u.name, u.phone_number,
       (select count(*)::int from devices d where d.user_id=u.id) devices,
       (select count(*)::int from contact_hashes h where h.owner_user_id=u.id) hashes
     from users u
     where u.name in ('Test 2','Test 3','pravan') or u.id in
       ('b14db3f5-d5e3-4ef5-831f-1d5c3c29da6b','22a622e2-f060-44de-bb02-0e7ba8ab7a83','4fbc158c-dbf3-4dd8-88f7-434a0bdf0c3d')
     order by devices desc`
  );
  console.log("\nCANDIDATES");
  for (const r of pairs.rows) console.log(r.id, JSON.stringify(r.name), r.phone_number, "devices=" + r.devices, "hashes=" + r.hashes);

  const msgsBySender = await c.query(
    `select sender_user_id, count(*)::int n from pending_messages group by 1 order by n desc limit 10`
  ).catch((e) => ({ rows: [{ err: e.message }] }));
  console.log("\nmsg senders", JSON.stringify(msgsBySender.rows));

  await c.end();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
