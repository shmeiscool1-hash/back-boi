// server.js
// Run: npm install express stripe cors mongodb && node server.js

const express = require('express');
const Stripe = require('stripe');
const cors = require('cors');
const { MongoClient } = require('mongodb');

const app = express();
const stripe = Stripe(process.env.STRIPE_SECRET_KEY || '');

const MONGO_URL = process.env.MONGO_URL || 'mongodb+srv://shmeiscool1_db_user:rSKF09Xe6cbvOaZ6@cluster0.ubk6kc3.mongodb.net/?appName=Cluster0';
const MIN_AMOUNT = 1;

// ── Moderation ────────────────────────────────────────────────────────────────

const BLOCKED = ['helloworld'];

function isBlocked(message) {
  const lower = message.toLowerCase();
  return BLOCKED.some(word => lower.includes(word));
}

// ── Database ──────────────────────────────────────────────────────────────────

let db;

async function connectDB() {
  const client = new MongoClient(MONGO_URL);
  await client.connect();
  db = client.db('leaderboard');
  console.log('✅ Connected to MongoDB');
}

async function getEntries() {
  return db.collection('entries').find().sort({ amount: -1 }).toArray();
}

async function upsertEntry(message, dollars) {
  const normalised = message.toLowerCase();
  const existing = await db.collection('entries').findOne({ normalised });
  if (existing) {
    await db.collection('entries').updateOne(
      { normalised },
      { $inc: { amount: dollars } }
    );
  } else {
    await db.collection('entries').insertOne({ message, normalised, amount: dollars });
  }
}

// ─────────────────────────────────────────────────────────────────────────────

app.use(cors());
app.use(express.json());

// ── Routes ───────────────────────────────────────────────────────────────────

// 1. Create a Stripe PaymentIntent
app.post('/create-payment-intent', async (req, res) => {
  const { message, amount } = req.body;

  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  if (isBlocked(message)) {
    return res.status(400).json({ error: 'Message not allowed.' });
  }

  const dollars = parseInt(amount);
  if (!dollars || dollars < MIN_AMOUNT) {
    return res.status(400).json({ error: `Minimum amount is $${MIN_AMOUNT}.` });
  }

  try {
    const paymentIntent = await stripe.paymentIntents.create({
      amount: dollars * 100,
      currency: 'usd',
      payment_method_types: ['card'],
      metadata: {
        message: message.trim().slice(0, 120),
        dollars: String(dollars),
      },
    });

    res.json({ clientSecret: paymentIntent.client_secret });
  } catch (err) {
    console.error('Stripe error:', err.message);
    res.status(500).json({ error: 'Payment setup failed.' });
  }
});

// 2. Confirm payment and update leaderboard
app.post('/confirm-payment', async (req, res) => {
  const { paymentIntentId } = req.body;

  if (!paymentIntentId) {
    return res.status(400).json({ error: 'Missing paymentIntentId.' });
  }

  try {
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId);

    if (pi.status !== 'succeeded') {
      return res.status(400).json({ error: 'Payment has not succeeded.' });
    }

    const message = pi.metadata.message;
    const dollars = parseInt(pi.metadata.dollars);

    if (!message || !dollars) {
      return res.status(400).json({ error: 'Missing metadata.' });
    }

    if (isBlocked(message)) {
      return res.status(400).json({ error: 'Message not allowed.' });
    }

    await upsertEntry(message, dollars);
    console.log(`✓ Leaderboard updated: "${message}" +$${dollars}`);

    const entries = await getEntries();
    res.json({ success: true, entries });
  } catch (err) {
    console.error('Confirm error:', err.message);
    res.status(500).json({ error: 'Could not verify payment.' });
  }
});

// 3. Get leaderboard
app.get('/leaderboard', async (req, res) => {
  try {
    const entries = await getEntries();
    res.json(entries);
  } catch (err) {
    res.status(500).json({ error: 'Could not load leaderboard.' });
  }
});

// 4. Admin bypass
app.post('/admin/post-message', async (req, res) => {
  const adminKey = process.env.ADMIN_KEY || 'myadminkey';
  const { key, message, amount } = req.body;

  if (key !== adminKey) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }

  if (!message || typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  if (isBlocked(message)) {
    return res.status(400).json({ error: 'Message not allowed.' });
  }

  const dollars = parseInt(amount) || 0;
  await upsertEntry(message.trim(), dollars);
  console.log(`[ADMIN] Posted: "${message}" $${dollars}`);

  const entries = await getEntries();
  res.json({ success: true, entries });
});

// ── Start ─────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3000;

connectDB().then(() => {
  app.listen(PORT, () => {
    console.log(`
  ✅ Server running at http://localhost:${PORT}
    `);
  });
}).catch(err => {
  console.error('Failed to connect to MongoDB:', err.message);
  process.exit(1);
});
