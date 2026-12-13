const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { connectDB } = require('../src/config/db');
const User = require('../src/models/User');
const DailySummary = require('../src/models/DailySummary');
const DispatchedPin = require('../src/models/DispatchedPin');
const Geofence = require('../src/models/Geofence');
const LocationLog = require('../src/models/LocationLog');
const Message = require('../src/models/Message');
const AppSetting = require('../src/models/AppSetting');

async function createProductionAdmin() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  const name = (process.env.ADMIN_NAME || 'JGM Admin').trim();
  const phone = (process.env.ADMIN_PHONE || '').trim();
  const employeeCode = (process.env.ADMIN_CODE || 'JGM-ADM-01').trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Set a valid ADMIN_EMAIL env var before running createAdmin.js');
  }
  if (password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('Set ADMIN_PASSWORD env var (8 to 72 characters)');
  }

  await connectDB();

  // Ensure all production indexes (including 60d/90d TTLs, unique email, 2dsphere) exist
  await Promise.all([
    User.syncIndexes(),
    DailySummary.syncIndexes(),
    DispatchedPin.syncIndexes(),
    Geofence.syncIndexes(),
    LocationLog.syncIndexes(),
    Message.syncIndexes(),
    AppSetting.syncIndexes(),
  ]);

  const passwordHash = await bcrypt.hash(password, 10);
  const existing = await User.findOne({ email }).lean();

  if (existing) {
    await User.updateOne(
      { _id: existing._id },
      {
        $set: {
          name,
          phone,
          employeeCode,
          role: 'admin',
          guiderId: null,
          isActive: true,
          passwordHash,
        },
        $inc: { tokenVersion: 1 },
      }
    );
    console.log(`[Admin] Updated production Admin account: ${email} (db: ${mongoose.connection.name})`);
  } else {
    await User.create({
      name,
      email,
      phone,
      employeeCode,
      role: 'admin',
      guiderId: null,
      isActive: true,
      passwordHash,
    });
    console.log(`[Admin] Created production Admin account: ${email} (db: ${mongoose.connection.name})`);
  }

  await mongoose.connection.close();
}

createProductionAdmin().catch((err) => {
  console.error('[Admin] Failed:', err.message);
  process.exit(1);
});
