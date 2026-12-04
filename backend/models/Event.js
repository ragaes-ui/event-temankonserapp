const mongoose = require('mongoose');

const tierSchema = new mongoose.Schema({
  name: { type: String, required: true }, // misal: Presale 1, VIP, Regular
  price: { type: Number, required: true, min: 1000 },
  quota: { type: Number, required: true, min: 1 }
});

const eventSchema = new mongoose.Schema({
  title: { type: String, required: true },
  venue: { type: String, required: true },
  eventDate: { type: String, required: true },
  description: { type: String, required: true },
  tiers: [tierSchema],
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model('Event', eventSchema);