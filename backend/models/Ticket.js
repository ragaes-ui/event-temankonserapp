const mongoose = require('mongoose');

const ticketSchema = new mongoose.Schema({
  ticketCode: { type: String, required: true, unique: true, index: true },
  orderId: { type: String, required: true },
  eventTitle: { type: String, required: true },
  holderName: { type: String, required: true },
  community: { type: String, default: 'Umum / Individu' },
  tierName: { type: String, required: true },
  qrCodeBase64: { type: String, required: true },
  isCheckedIn: { type: Boolean, default: false },
  checkedInAt: { type: Date, default: null }
}, { timestamps: true });

module.exports = mongoose.model('Ticket', ticketSchema);