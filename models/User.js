const mongoose = require('mongoose');
const UserSchema = new mongoose.Schema({
    email: { type: String, unique: true, required: true },
    password: { type: String, required: true },
    theme: { type: String, enum: ['light', 'dark'], default: 'light' }
});
module.exports = mongoose.model('User', UserSchema);