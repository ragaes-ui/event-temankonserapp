const mongoose = require('mongoose');

const payoutSchema = new mongoose.Schema({
  amount: { type: Number, required: true, min: 10000 },
  bankName: { type: String, required: true },
  accountNumber: { type: String, required: true },
  accountHolder: { type: String, required: true },
  status: { type: String, enum: ['PROCESSED', 'COMPLETED'], default: 'PROCESSED' }
}, { timestamps: true });

module.exports = mongoose.model('Payout', payoutSchema);