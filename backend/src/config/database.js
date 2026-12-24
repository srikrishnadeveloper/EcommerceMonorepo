// Shared connection helper for scripts and tests. Precedence must match
// server.js: MONGODB_URI first, then DATABASE — a mismatch would probe one
// URI at startup and connect to another.
const mongoose = require('mongoose');

const connectDB = async () => {
  const uri = process.env.MONGODB_URI || process.env.DATABASE || 'mongodb://localhost:27017/ecommerce';
  await mongoose.connect(uri);
  return mongoose.connection;
};

module.exports = { connectDB };
