const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const eoUserSchema = new mongoose.Schema({
  username: { 
    type: String, 
    required: true, 
    unique: true, 
    trim: true 
  },
  password: { 
    type: String, 
    required: true 
  },
  organizationName: { 
    type: String, 
    default: 'Event Organizer' 
  }
}, { timestamps: true });

// Hapus parameter 'next' pada fungsi async
eoUserSchema.pre('save', async function() {
  if (!this.isModified('password')) return;
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

eoUserSchema.methods.comparePassword = async function(candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('EOUser', eoUserSchema);