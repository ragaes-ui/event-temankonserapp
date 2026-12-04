require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');

const eoRoutes = require('./routes/eoRoutes');
const publicRoutes = require('./routes/publicRoutes');
const Order = require('./models/Order');

const app = express();
// Konfigurasi CORS di paling atas
const corsOptions = {
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
};
app.use(cors(corsOptions));
app.use(express.json());

const supabase = createClient(
  process.env.SUPABASE_URL || '',
  process.env.SUPABASE_SERVICE_KEY || ''
);

// FUNGSI AUTO-CLEANUP: Hapus bukti transfer di Supabase yang berumur > 30 hari
async function cleanupExpiredPaymentProofs() {
  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const expiredOrders = await Order.find({
      paidAt: { $lte: thirtyDaysAgo },
      paymentProofPath: { $ne: null }
    });

    if (!expiredOrders.length) return;

    const filesToDelete = expiredOrders.map(o => o.paymentProofPath);

    const { error } = await supabase.storage
      .from(process.env.SUPABASE_BUCKET)
      .remove(filesToDelete);

    if (error) {
      console.error('Gagal menghapus file lama dari Supabase:', error.message);
      return;
    }

    await Order.updateMany(
      { _id: { $in: expiredOrders.map(o => o._id) } },
      { $set: { paymentProofUrl: null, paymentProofPath: null } }
    );

    console.log(`[Auto-Cleanup] ${filesToDelete.length} bukti transfer (> 30 hari) berhasil dihapus dari Supabase.`);
  } catch (err) {
    console.error('Error saat menjalankan auto-cleanup:', err.message);
  }
}

// Koneksi MongoDB yang aman untuk Serverless (Vercel) maupun VPS/Lokal
let cachedPromise = null;

async function connectDB() {
  if (mongoose.connection.readyState === 1) return;

  if (!cachedPromise) {
    cachedPromise = mongoose.connect(process.env.MONGO_URI, {
      serverSelectionTimeoutMS: 10000
    }).catch((err) => {
      cachedPromise = null;
      throw err;
    });
  }

  await cachedPromise;

  if (!process.env.VERCEL && !global.__cleanupStarted) {
    global.__cleanupStarted = true;
    cleanupExpiredPaymentProofs();
    setInterval(cleanupExpiredPaymentProofs, 24 * 60 * 60 * 1000);
  }
}
app.get('/favicon.ico', (req, res) => res.status(204).end());
// Pastikan DB terkoneksi sebelum memproses request API apa pun
app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (err) {
    console.error('MongoDB Connection Error:', err);
    res.status(500).json({ message: 'Koneksi database gagal' });
  }
});

// Health check root URL
app.get('/', (req, res) => {
  res.json({ status: 'OK', message: 'Venue Ticketing API is running' });
});

app.use('/api/eo', eoRoutes);
app.use('/api/public', publicRoutes);

// Jalankan server lokal hanya jika tidak berjalan di Vercel
if (!process.env.VERCEL) {
  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => console.log(`Server berjalan di port ${PORT}`));
}

module.exports = app;