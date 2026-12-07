const express = require('express');
const router = express.Router();
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');
const QRCode = require('qrcode');

const Event = require('../models/Event');
const Order = require('../models/Order');
const Ticket = require('../models/Ticket');
const verifyReceiptOCR = require('../utils/verifyReceiptOCR');
const sendTicketEmail = require('../utils/sendTicketEmail');

// Helper Supabase Client (lazy-init agar aman saat cold start)
function getSupabase() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    throw new Error('Konfigurasi SUPABASE_URL / SUPABASE_SERVICE_KEY belum diatur di environment.');
  }
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
}

// Limit Multer maksimal 2MB
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 }
});

// 1. AMBIL DAFTAR EVENT AKTIF
router.get('/events', async (req, res) => {
  try {
    const events = await Event.find({ isActive: true }).sort({ createdAt: -1 });
    res.json(events);
  } catch (err) {
    res.status(500).json({ message: 'Gagal memuat daftar event' });
  }
});

// 2. BUAT PESANAN (PENDING) & ARAHKAN KE HALAMAN CHECKOUT TRANSFER
router.post('/checkout', async (req, res) => {
  try {
    const { eventId, tierId, fullName, community, email, phone, qty } = req.body;
    const quantity = Number(qty);

    const event = await Event.findById(eventId);
    if (!event) return res.status(404).json({ message: 'Event tidak ditemukan' });

    const selectedTier = event.tiers.id(tierId);
    if (!selectedTier || quantity < 1) {
      return res.status(400).json({ message: 'Kategori tiket atau jumlah tidak valid' });
    }

    const grossAmount = selectedTier.price * quantity;
    const orderId = `TIX-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;

    await Order.create({
      orderId,
      eventId: event._id,
      eventTitle: event.title,
      fullName,
      community: community?.trim() || 'Umum / Individu',
      email,
      phone,
      tierName: selectedTier.name,
      unitPrice: selectedTier.price,
      qty: quantity,
      grossAmount,
      status: 'PENDING'
    });

    res.status(201).json({ orderId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Gagal membuat pesanan' });
  }
});

// 3. AMBIL DETAIL ORDER & INFO REKENING UNTUK HALAMAN CHECKOUT
router.get('/order/:orderId', async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ message: 'Pesanan tidak ditemukan' });

    res.json({
      order,
      bankInfo: {
        bankName: process.env.BANK_NAME || 'BCA',
        accountNumber: process.env.BANK_ACCOUNT_NUMBER || '1234567890',
        accountHolder: process.env.BANK_ACCOUNT_HOLDER || 'Panitia Event'
      }
    });
  } catch (err) {
    res.status(500).json({ message: 'Gagal memuat detail pesanan' });
  }
});

// 4. UPLOAD BUKTI TRANSFER KE SUPABASE -> VALIDASI OCR -> PAID / PENDING_REVIEW
router.post('/confirm-transfer/:orderId', (req, res, next) => {
  upload.single('proof')(req, res, (err) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ message: 'Ukuran foto maksimal 2MB! Silakan kompres atau perkecil screenshot.' });
    }
    if (err) {
      return res.status(400).json({ message: 'Gagal memproses file gambar.' });
    }
    next();
  });
}, async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ message: 'Pesanan tidak ditemukan' });

    if (!req.file) {
      return res.status(400).json({ message: 'Wajib mengunggah foto/screenshot bukti transfer!' });
    }

    // STEP A: Upload file ke Supabase Storage terlebih dahulu
    const supabase = getSupabase();
    const fileExt = req.file.originalname.split('.').pop();
    const fileName = `${order.orderId}-${Date.now()}.${fileExt}`;

    const { error: uploadError } = await supabase.storage
      .from(process.env.SUPABASE_BUCKET)
      .upload(fileName, req.file.buffer, {
        contentType: req.file.mimetype,
        upsert: true
      });

    if (uploadError) {
      console.error('Supabase Upload Error:', uploadError);
      return res.status(500).json({ message: 'Gagal mengunggah bukti ke Supabase Storage' });
    }

    const { data: publicUrlData } = supabase.storage
      .from(process.env.SUPABASE_BUCKET)
      .getPublicUrl(fileName);

    // STEP B: Validasi bukti transfer dengan OCR (batas maksimal 4.5 detik)
    const ocrCheck = await verifyReceiptOCR(req.file.buffer, order.grossAmount);

    // STEP C1: Jika OCR tidak 100% cocok / timeout -> Masuk antrean PENDING_REVIEW (ACC Manual EO)
    if (!ocrCheck.isValid) {
      order.status = 'PENDING_REVIEW';
      order.paymentProofUrl = publicUrlData.publicUrl;
      order.paymentProofPath = fileName;
      await order.save();

      return res.json({
        status: 'PENDING_REVIEW',
        message: 'Bukti transfer diterima dan sedang menunggu verifikasi manual oleh panitia.',
        orderId: order.orderId
      });
    }

    // STEP C2: Lolos OCR 100% -> Langsung PAID & Generate QR Code tiket
    if (order.status !== 'PAID') {
      order.status = 'PAID';
      order.paymentProofUrl = publicUrlData.publicUrl;
      order.paymentProofPath = fileName;
      order.paidAt = new Date();
      await order.save();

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
    
    try {
        await sendTicketEmail(order, ticketsToCreate);
      } catch (emailErr) {
        console.error('Gagal mengirim email tiket otomatis:', emailErr.message);
      }
    }
    res.json({
      status: 'PAID',
      message: 'Konfirmasi transfer berhasil! Barcode tiket siap digunakan.',
      orderId: order.orderId
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Terjadi kesalahan saat konfirmasi transfer', error: err.message });
  }
});

// 5. AMBIL E-TICKET & BARCODE PEMBELI
router.get('/tickets/:orderId', async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ message: 'Pesanan tidak ditemukan' });

    if (order.status !== 'PAID') {
      return res.json({ status: order.status, order, tickets: [] });
    }

    const tickets = await Ticket.find({ orderId: order.orderId });
    res.json({ status: 'PAID', order, tickets });
  } catch (err) {
    res.status(500).json({ message: 'Gagal memuat tiket' });
  }
});

module.exports = router;