/* Vercel serverless function: the only thing that talks to MongoDB.
   The connection string stays here, server-side; the browser never sees it. */
const { MongoClient } = require('mongodb');

const URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'budget';
const COLLECTION = 'state';
const DOC_ID = 'state';
const SECRET = process.env.APP_SECRET;

// Serverless invocations reuse the same process, so hold the connection
// across calls instead of dialling MongoDB on every request.
let cache = global.__budgetMongo;
if (!cache) cache = global.__budgetMongo = { promise: null };

function collection() {
  if (!URI) return Promise.reject(new Error('MONGODB_URI is not set on the server.'));
  if (!cache.promise) {
    cache.promise = MongoClient.connect(URI, { maxPoolSize: 5 }).catch(function (err) {
      cache.promise = null; // let the next request retry a failed connection
      throw err;
    });
  }
  return cache.promise.then(function (client) {
    return client.db(DB_NAME).collection(COLLECTION);
  });
}

function strip(doc) {
  if (!doc) return null;
  delete doc._id;
  return doc;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (SECRET && req.headers['x-app-secret'] !== SECRET) {
    res.status(401).json({ error: 'Wrong or missing passphrase.' });
    return;
  }

  try {
    const col = await collection();

    if (req.method === 'GET') {
      const doc = await col.findOne({ _id: DOC_ID });
      res.status(200).json(strip(doc));
      return;
    }

    if (req.method === 'PUT') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const state = body && body.state;
      if (!state || typeof state !== 'object') {
        res.status(400).json({ error: 'Expected a state object.' });
        return;
      }

      // Optimistic concurrency: refuse the write if someone else saved after
      // the copy this client started from, and hand back what is stored so
      // the app can tell the user rather than silently losing an entry.
      const base = Number(body.baseUpdatedAt) || 0;
      const current = await col.findOne({ _id: DOC_ID }, { projection: { updatedAt: 1 } });
      if (current && Number(current.updatedAt || 0) > base) {
        const full = await col.findOne({ _id: DOC_ID });
        res.status(409).json({ error: 'Newer data on the server.', state: strip(full) });
        return;
      }

      const doc = Object.assign({}, state, { _id: DOC_ID, savedAt: new Date() });
      await col.replaceOne({ _id: DOC_ID }, doc, { upsert: true });
      res.status(200).json({ ok: true, updatedAt: state.updatedAt || 0 });
      return;
    }

    res.setHeader('Allow', 'GET, PUT');
    res.status(405).json({ error: 'Method not allowed.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
