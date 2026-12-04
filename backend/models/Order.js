const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
  orderId: { type: String, required: true, unique: true, index: true },
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  eventTitle: { type: String, required: true },
  fullName: { type: String, required: true },
  community: { type: String, default: 'Umum / Individu' }, // <-- Tambahan Asal Komunitas
  email: { type: String, required: true },
  phone: { type: String, required: true },
  tierName: { type: String, required: true },
  unitPrice: { type: Number, required: true },
  qty: { type: Number, required: true },
  grossAmount: { type: Number, required: true },
  status: { type: String, enum: ['PENDING', 'PENDING_REVIEW', 'PAID', 'REJECTED'], default: 'PENDING' },
  paymentProofUrl: { type: String, default: null },
  paymentProofPath: { type: String, default: null },
  paidAt: { type: Date }
}, { timestamps: true });

module.exports = mongoose.model('Order', orderSchema);