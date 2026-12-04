require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');

const eoRoutes = require('./routes/eoRoutes');
const publicRoutes = require('./routes/publicRoutes');
const Order = require('./models/Order');

const app = express();
app.use(cors());
app.use(express.json());

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// FUNGSI AUTO-CLEANUP: Hapus bukti transfer di Supabase yang berumur > 30 hari
async function cleanupExpiredPaymentProofs() {
  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    // Cari transaksi yang sudah dibayar > 30 hari lalu dan masih punya file di Supabase
    const expiredOrders = await Order.find({
      paidAt: { $lte: thirtyDaysAgo },
      paymentProofPath: { $ne: null }
    });

    if (!expiredOrders.length) return;

    const filesToDelete = expiredOrders.map(o => o.paymentProofPath);

    // Hapus file secara massal dari bucket Supabase
    const { error } = await supabase.storage
      .from(process.env.SUPABASE_BUCKET)
      .remove(filesToDelete);

    if (error) {
      console.error('Gagal menghapus file lama dari Supabase:', error.message);
      return;
    }

    // Kosongkan URL & path di MongoDB (riwayat transaksi & tiket tetap aman)
    await Order.updateMany(
      { _id: { $in: expiredOrders.map(o => o._id) } },
      { $set: { paymentProofUrl: null, paymentProofPath: null } }
    );

    console.log(`[Auto-Cleanup] ${filesToDelete.length} bukti transfer (> 30 hari) berhasil dihapus dari Supabase.`);
  } catch (err) {
    console.error('Error saat menjalankan auto-cleanup:', err.message);
  }
}

mongoose.connect(process.env.MONGO_URI)
  .then(() => {
    console.log('MongoDB Connected');
    // Jalankan pembersihan saat server start, lalu ulangi setiap 24 jam
    cleanupExpiredPaymentProofs();
    setInterval(cleanupExpiredPaymentProofs, 24 * 60 * 60 * 1000);
  })
  .catch(err => console.error('MongoDB Error:', err));

app.use('/api/eo', eoRoutes);
app.use('/api/public', publicRoutes);

if (process.env.NODE_ENV !== 'production') {
  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => console.log(`Server berjalan di port ${PORT}`));
}

module.exports = app;