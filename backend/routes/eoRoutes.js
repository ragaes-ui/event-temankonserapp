const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const QRCode = require('qrcode');
const authEO = require('../middleware/authEO');

const EOUser = require('../models/EOUser');
const Event = require('../models/Event');
const Order = require('../models/Order');
const Ticket = require('../models/Ticket');
const Payout = require('../models/Payout');
const { createClient } = require('@supabase/supabase-js');
const sendTicketEmail = require('../utils/sendTicketEmail');
function getSupabase() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    throw new Error('Konfigurasi SUPABASE_URL / SUPABASE_SERVICE_KEY belum diatur di environment.');
  }
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
}

// ACC MANUAL TRANSAKSI OLEH EO -> UBAH KE PAID & TERBITKAN BARCODE TIKET
router.put('/orders/:orderId/approve', authEO, async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ message: 'Transaksi tidak ditemukan' });

    if (order.status === 'PAID') {
      return res.status(400).json({ message: 'Transaksi ini sudah berstatus PAID.' });
    }

    order.status = 'PAID';
    order.paidAt = new Date();
    await order.save();

    // Generate QR Code tiket sesuai jumlah qty jika belum ada
    const existingTickets = await Ticket.countDocuments({ orderId: order.orderId });
    if (existingTickets === 0) {
      const ticketsToCreate = [];
      for (let i = 0; i < order.qty; i++) {
        const ticketCode = `GATE-${crypto.randomUUID().split('-')[0].toUpperCase()}-${Date.now().toString().slice(-4)}`;
        const qrCodeBase64 = await QRCode.toDataURL(ticketCode, { width: 400, margin: 2 });

        ticketsToCreate.push({
          ticketCode,
          orderId: order.orderId,
          eventTitle: order.eventTitle,
          holderName: order.fullName,
          community: order.community || 'Umum / Individu',
          tierName: order.tierName,
          qrCodeBase64
        });
      }
      await Ticket.insertMany(ticketsToCreate);
    }

const finalTickets = await Ticket.find({ orderId: order.orderId });
    try {
      await sendTicketEmail(order, finalTickets);
    } catch (emailErr) {
      console.error('Gagal mengirim email tiket setelah ACC manual:', emailErr.message);
    }

    res.json({ message: `Transaksi ${order.orderId} berhasil di-ACC! Barcode tiket telah diterbitkan.` });
  } catch (err) {
    console.error('Approve Order Error:', err);
    res.status(500).json({ message: 'Gagal menyetujui transaksi secara manual.', error: err.message });
  }
});
// HAPUS TRANSAKSI & BUKTI TRANSFER DI SUPABASE
// HAPUS TRANSAKSI & BUKTI TRANSFER DI SUPABASE
router.delete('/orders/:orderId', authEO, async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) {
      return res.status(404).json({ message: 'Transaksi tidak ditemukan' });
    }

    // Hapus file bukti transfer di Supabase jika ada
    if (order.paymentProofPath) {
      try {
        const supabase = getSupabase();
        await supabase.storage
          .from(process.env.SUPABASE_BUCKET)
          .remove([order.paymentProofPath]);
      } catch (storageErr) {
        console.error('Gagal hapus bukti dari Supabase:', storageErr.message);
      }
    }

    // Hapus data tiket terkait & data transaksi
    await Ticket.deleteMany({ orderId: order.orderId });
    await Order.deleteOne({ _id: order._id });

    res.json({ message: `Transaksi ${order.orderId} berhasil dihapus!` });
  } catch (err) {
    res.status(500).json({ message: 'Gagal menghapus transaksi', error: err.message });
  }
});

// 0. REGISTER AKUN EO BARU (Password otomatis di-hash di database)
router.post('/register', async (req, res) => {
  try {
    const { username, password, organizationName, setupKey } = req.body;

    if (setupKey !== process.env.EO_SETUP_KEY) {
      return res.status(403).json({ message: 'Kode registrasi EO salah!' });
    }

    const existingUser = await EOUser.findOne({ username });
    if (existingUser) {
      return res.status(400).json({ message: 'Username sudah terdaftar!' });
    }

    const newEO = await EOUser.create({
      username,
      password,
      organizationName
    });

    res.status(201).json({ 
      message: 'Akun EO berhasil dibuat!', 
      username: newEO.username 
    });
  } catch (err) {
    res.status(500).json({ message: 'Gagal mendaftarkan EO', error: err.message });
  }
});

// 1. LOGIN EO (Cek dari MongoDB & Verifikasi Hash)
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    const eoUser = await EOUser.findOne({ username });
    if (!eoUser) {
      return res.status(401).json({ message: 'Username atau password salah!' });
    }

    const isMatch = await eoUser.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ message: 'Username atau password salah!' });
    }

    const token = jwt.sign(
      { id: eoUser._id, role: 'EO', username: eoUser.username },
      process.env.JWT_SECRET,
      { expiresIn: '24h' }
    );

    return res.json({ 
      token, 
      username: eoUser.username, 
      organizationName: eoUser.organizationName 
    });
  } catch (err) {
    res.status(500).json({ message: 'Error saat proses login' });
  }
});

// 2. BUAT EVENT BARU & HARGA TIKET
router.post('/events', authEO, async (req, res) => {
  try {
    const { title, venue, eventDate, description, tiers } = req.body;
    if (!title || !tiers || !tiers.length) {
      return res.status(400).json({ message: 'Judul event dan minimal 1 kategori harga wajib diisi.' });
    }
    const event = await Event.create({ title, venue, eventDate, description, tiers });
    res.status(201).json({ message: 'Event berhasil diterbitkan!', event });
  } catch (err) {
    res.status(500).json({ message: 'Gagal membuat event', error: err.message });
  }
});

// 3. DASHBOARD DATA: RINGKASAN SALDO, HISTORY TRANSAKSI & RIWAYAT WITHDRAW
router.get('/dashboard', authEO, async (req, res) => {
  try {
    const orders = await Order.find().sort({ createdAt: -1 });
    const payouts = await Payout.find().sort({ createdAt: -1 });
    const events = await Event.find().sort({ createdAt: -1 });

    // Hitung total pendapatan dari transaksi PAID
    const totalRevenue = orders
      .filter(o => o.status === 'PAID')
      .reduce((sum, o) => sum + o.grossAmount, 0);

    // Hitung total yang sudah ditarik
    const totalWithdrawn = payouts.reduce((sum, p) => sum + p.amount, 0);
    const availableBalance = totalRevenue - totalWithdrawn;

    res.json({
      balance: {
        totalRevenue,
        totalWithdrawn,
        availableBalance
      },
      orders,
      payouts,
      events
    });
  } catch (err) {
    res.status(500).json({ message: 'Gagal memuat data dashboard' });
  }
});

// 4. TARIK SALDO PENDAPATAN (WITHDRAW)
router.post('/withdraw', authEO, async (req, res) => {
  try {
    const { amount, bankName, accountNumber, accountHolder } = req.body;
    const withdrawAmount = Number(amount);

    const paidOrders = await Order.find({ status: 'PAID' });
    const payouts = await Payout.find();

    const totalRevenue = paidOrders.reduce((sum, o) => sum + o.grossAmount, 0);
    const totalWithdrawn = payouts.reduce((sum, p) => sum + p.amount, 0);
    const availableBalance = totalRevenue - totalWithdrawn;

    if (withdrawAmount < 10000) {
      return res.status(400).json({ message: 'Minimal penarikan Rp 10.000' });
    }
    if (withdrawAmount > availableBalance) {
      return res.status(400).json({ message: 'Saldo pendapatan tidak mencukupi!' });
    }

    const payout = await Payout.create({
      amount: withdrawAmount,
      bankName,
      accountNumber,
      accountHolder
    });

    res.status(201).json({
      message: 'Permintaan tarik saldo berhasil dicatat & sedang diproses ke rekening.',
      payout
    });
  } catch (err) {
    res.status(500).json({ message: 'Gagal memproses penarikan saldo' });
  }
});

// 5. SCANNER GATE VENUE (TERPROTEKSI HANYA AKUN EO)
router.post('/gate/scan', authEO, async (req, res) => {
  try {
    const { ticketCode } = req.body;
    const ticket = await Ticket.findOne({ ticketCode: ticketCode?.trim() });

    if (!ticket) {
      return res.status(404).json({ valid: false, message: 'TIKET TIDAK DITEMUKAN / PALSU' });
    }

    if (ticket.isCheckedIn) {
      const jam = new Date(ticket.checkedInAt).toLocaleTimeString('id-ID');
      return res.status(409).json({
        valid: false,
        message: `DITOLAK! Sudah masuk pada pukul ${jam}`
      });
    }

    ticket.isCheckedIn = true;
    ticket.checkedInAt = new Date();
    await ticket.save();

    res.json({
      valid: true,
      message: 'AKSES DITERIMA - SILAKAN MASUK',
      holderName: ticket.holderName,
      eventTitle: ticket.eventTitle,
      tierName: ticket.tierName
    });
  } catch (err) {
    res.status(500).json({ valid: false, message: 'Error sistem scanner' });
  }
});

// EDIT EVENT
router.put('/events/:id', authEO, async (req, res) => {
  try {
    const { title, venue, eventDate, description, tiers, isActive } = req.body;
    const updatedEvent = await Event.findByIdAndUpdate(
      req.params.id,
      { title, venue, eventDate, description, tiers, isActive },
      { new: true, runValidators: true }
    );

    if (!updatedEvent) {
      return res.status(404).json({ message: 'Event tidak ditemukan' });
    }
    res.json({ message: 'Event berhasil diperbarui!', event: updatedEvent });
  } catch (err) {
    res.status(500).json({ message: 'Gagal memperbarui event', error: err.message });
  }
});

// HAPUS EVENT
router.delete('/events/:id', authEO, async (req, res) => {
  try {
    const deletedEvent = await Event.findByIdAndDelete(req.params.id);
    if (!deletedEvent) {
      return res.status(404).json({ message: 'Event tidak ditemukan' });
    }
    res.json({ message: 'Event berhasil dihapus!' });
  } catch (err) {
    res.status(500).json({ message: 'Gagal menghapus event', error: err.message });
  }
});
// HAPUS FILE BUKTI TRANSFER DI SUPABASE SAJA (DATA ORDER & TIKET TETAP ADA)
router.delete('/orders/:orderId/proof', authEO, async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) {
      return res.status(404).json({ message: 'Transaksi tidak ditemukan' });
    }

    if (!order.paymentProofPath && !order.paymentProofUrl) {
      return res.status(400).json({ message: 'Transaksi ini tidak memiliki file bukti transfer.' });
    }

    // Ambil nama file dari paymentProofPath atau ekstrak dari URL publik jika path kosong
    const filePath = order.paymentProofPath || order.paymentProofUrl.split('/').pop().split('?')[0];

    const supabase = getSupabase();
    const { error: storageError } = await supabase.storage
      .from(process.env.SUPABASE_BUCKET)
      .remove([filePath]);

    if (storageError) {
      console.error('Supabase Delete Proof Error:', storageError);
      return res.status(500).json({
        message: 'Gagal menghapus file bukti dari Supabase Storage',
        error: storageError.message
      });
    }

    // Kosongkan referensi URL & Path bukti di MongoDB
    order.paymentProofUrl = null;
    order.paymentProofPath = null;
    await order.save();

    res.json({ message: `File bukti transfer untuk ${order.orderId} berhasil dihapus dari Supabase!` });
  } catch (err) {
    console.error('Delete Proof Error:', err);
    res.status(500).json({ message: 'Gagal menghapus bukti transaksi', error: err.message });
  }
});

// UBAH PASSWORD AKUN EO
router.put('/change-password', authEO, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword || newPassword.length < 6) {
      return res.status(400).json({ message: 'Password baru minimal 6 karakter.' });
    }

    const eoUser = await EOUser.findById(req.eo.id);
    if (!eoUser) {
      return res.status(404).json({ message: 'Akun EO tidak ditemukan.' });
    }

    const isMatch = await eoUser.comparePassword(currentPassword);
    if (!isMatch) {
      return res.status(401).json({ message: 'Password lama salah!' });
    }

    eoUser.password = newPassword;
    await eoUser.save();

    res.json({ message: 'Password berhasil diperbarui! Gunakan password baru saat login berikutnya.' });
  } catch (err) {
    res.status(500).json({ message: 'Gagal mengubah password', error: err.message });
  }
});

// AMBIL DATA BARCODE PER ORDER UNTUK CETAK GELANG VENUE
router.get('/orders/:orderId/wristbands', authEO, async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ message: 'Transaksi tidak ditemukan' });

    const tickets = await Ticket.find({ orderId: req.params.orderId });
    if (!tickets.length) {
      return res.status(404).json({ message: 'Belum ada barcode tiket untuk transaksi ini' });
    }

    res.json({ order, tickets });
  } catch (err) {
    res.status(500).json({ message: 'Gagal memuat data gelang' });
  }
});
// TOLAK BUKTI TRANSFER (JIKA GAMBAR TIDAK TERBACA / TIDAK VALID)
// TOLAK BUKTI TRANSFER (JIKA GAMBAR TIDAK TERBACA / TIDAK VALID)
router.put('/orders/:orderId/reject-proof', authEO, async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ message: 'Transaksi tidak ditemukan' });

    if (order.paymentProofPath) {
      try {
        const supabase = getSupabase();
        await supabase.storage
          .from(process.env.SUPABASE_BUCKET)
          .remove([order.paymentProofPath]);
      } catch (storageErr) {
        console.error('Gagal hapus bukti dari Supabase:', storageErr.message);
      }
    }

    order.status = 'PENDING';
    order.paymentProofUrl = null;
    order.paymentProofPath = null;
    await order.save();

    res.json({ message: `Bukti untuk ${order.orderId} ditolak. Pembeli dapat mengunggah ulang bukti yang jelas.` });
  } catch (err) {
    res.status(500).json({ message: 'Gagal menolak bukti transfer', error: err.message });
  }
});

// AMBIL SEMUA BARCODE TIKET PAID UNTUK CETAK MASSAL SEMUA GELANG BUYER
router.get('/wristbands/all', authEO, async (req, res) => {
  try {
    const paidOrders = await Order.find({ status: 'PAID' }).sort({ paidAt: 1 });
    const paidOrderIds = paidOrders.map(o => o.orderId);

    const tickets = await Ticket.find({ orderId: { $in: paidOrderIds } }).sort({ createdAt: 1 });
    if (!tickets.length) {
      return res.status(404).json({ message: 'Belum ada tiket berstatus PAID untuk dicetak.' });
    }

    res.json({ totalOrders: paidOrders.length, tickets });
  } catch (err) {
    res.status(500).json({ message: 'Gagal memuat semua data gelang', error: err.message });
  }
});
module.exports = router;