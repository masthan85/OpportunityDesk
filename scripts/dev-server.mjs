// Local preview of the built Worker. Not deployed: it signs every request in as a test
// user and keeps data in a local SQLite file, standing in for Sites and D1.
// Usage: npm run dev   (PORT=8787 DEV_USER=local-user SIGNED_OUT=1 to see the sign-in page)
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const root = new URL('..', import.meta.url);
const { default: worker } = await import(new URL('dist/server/index.js', root));
const db = new DatabaseSync(new URL('dev.sqlite', root).pathname);
db.exec('CREATE TABLE IF NOT EXISTS _dev_migrations (tag TEXT PRIMARY KEY)');
for (const { tag } of JSON.parse(readFileSync(new URL('drizzle/meta/_journal.json', root), 'utf8')).entries) {
  if (db.prepare('SELECT 1 FROM _dev_migrations WHERE tag=?').get(tag)) continue;
  db.exec(readFileSync(new URL(`drizzle/${tag}.sql`, root), 'utf8'));
  db.prepare('INSERT INTO _dev_migrations(tag) VALUES(?)').run(tag);
}
const DB = {
  prepare(sql) {
    const statement = db.prepare(sql);
    const bound = (...args) => ({
      first: async () => statement.get(...args) ?? null,
      all: async () => ({ results: statement.all(...args) }),
      run: async () => ({ meta: statement.run(...args) }),
    });
    return { ...bound(), bind: bound };
  },
};

const port = Number(process.env.PORT || 8787);
const user = process.env.DEV_USER || 'local-user';
http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(key, value);
  headers.delete('oai-authenticated-user-id');
  headers.delete('oai-authenticated-user-email');
  if (!process.env.SIGNED_OUT) headers.set('oai-authenticated-user-id', user);
  const request = new Request(`http://localhost:${port}${req.url}`, {
    method: req.method, headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
  });
  try {
    const response = await worker.fetch(request, { DB });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    res.writeHead(500).end('Local preview error');
  }
}).listen(port, () => console.log(`Opportunity Desk preview: http://localhost:${port} (signed in as ${process.env.SIGNED_OUT ? 'nobody' : user})`));
