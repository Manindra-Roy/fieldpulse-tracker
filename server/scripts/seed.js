const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { connectDB } = require('../src/config/db');
const User = require('../src/models/User');
const Geofence = require('../src/models/Geofence');

const DEFAULT_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || 'Jgm@2026!';
const RESET_PASSWORDS = process.argv.includes('--reset-passwords');

function buildUserUpsert(fields, passwordHash) {
  if (RESET_PASSWORDS) {
    return {
      $set: { ...fields, isActive: true, passwordHash },
      $inc: { tokenVersion: 1 },
    };
  }
  return {
    $set: fields,
    $setOnInsert: { isActive: true, passwordHash },
  };
}

async function seed() {
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--allow-production-seed')) {
    throw new Error(
      'Refusing to seed demo accounts in production. Use scripts/createAdmin.js to bootstrap your production Admin.'
    );
  }
  await connectDB();

  const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);

  // 1. Admin
  const admin = await User.findOneAndUpdate(
    { email: 'admin@jgmindustries.in' },
    buildUserUpsert(
      {
        name: 'JGM System Admin',
        phone: '+91-9810000001',
        employeeCode: 'JGM-ADM-01',
        role: 'admin',
        guiderId: null,
      },
      passwordHash
    ),
    { upsert: true, new: true }
  );

  // 2. Two Guiders
  const guider1 = await User.findOneAndUpdate(
    { email: 'guider1@jgmindustries.in' },
    buildUserUpsert(
      {
        name: 'Rajesh Sharma (North Guider)',
        phone: '+91-9810000101',
        employeeCode: 'JGM-GDR-01',
        role: 'guider',
        guiderId: null,
      },
      passwordHash
    ),
    { upsert: true, new: true }
  );

  const guider2 = await User.findOneAndUpdate(
    { email: 'guider2@jgmindustries.in' },
    buildUserUpsert(
      {
        name: 'Priya Verma (South Guider)',
        phone: '+91-9810000102',
        employeeCode: 'JGM-GDR-02',
        role: 'guider',
        guiderId: null,
      },
      passwordHash
    ),
    { upsert: true, new: true }
  );

  // 3. Five Sample Field Agents (3 under Guider 1, 2 under Guider 2)
  const sampleAgents = [
    {
      email: 'agent1@jgmindustries.in',
      name: 'Amit Kumar',
      phone: '+91-9810001001',
      employeeCode: 'JGM-AGT-01',
      guiderId: guider1._id,
    },
    {
      email: 'agent2@jgmindustries.in',
      name: 'Vikram Singh',
      phone: '+91-9810001002',
      employeeCode: 'JGM-AGT-02',
      guiderId: guider1._id,
    },
    {
      email: 'agent3@jgmindustries.in',
      name: 'Suresh Yadav',
      phone: '+91-9810001003',
      employeeCode: 'JGM-AGT-03',
      guiderId: guider1._id,
    },
    {
      email: 'agent4@jgmindustries.in',
      name: 'Neha Patel',
      phone: '+91-9810001004',
      employeeCode: 'JGM-AGT-04',
      guiderId: guider2._id,
    },
    {
      email: 'agent5@jgmindustries.in',
      name: 'Deepak Joshi',
      phone: '+91-9810001005',
      employeeCode: 'JGM-AGT-05',
      guiderId: guider2._id,
    },
  ];

  const createdAgents = [];
  for (const ag of sampleAgents) {
    const doc = await User.findOneAndUpdate(
      { email: ag.email },
      buildUserUpsert(
        {
          name: ag.name,
          phone: ag.phone,
          employeeCode: ag.employeeCode,
          role: 'agent',
          guiderId: ag.guiderId,
        },
        passwordHash
      ),
      { upsert: true, new: true }
    );
    createdAgents.push(doc);
  }

  // 4. Sample Territory Geofences (Delhi NCR Industrial Zones)
  await Geofence.findOneAndUpdate(
    { name: 'North Delhi Industrial Territory' },
    {
      $set: {
        description: 'Primary field marketing zone for North Team',
        guiderId: guider1._id,
        assignedAgentIds: createdAgents.slice(0, 3).map((a) => a._id),
        color: '#2563eb',
        isActive: true,
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [77.15, 28.60],
              [77.26, 28.60],
              [77.26, 28.70],
              [77.15, 28.70],
              [77.15, 28.60],
            ],
          ],
        },
      },
    },
    { upsert: true, new: true }
  );

  await Geofence.findOneAndUpdate(
    { name: 'South NCR & Okhla Territory' },
    {
      $set: {
        description: 'Primary field marketing zone for South Team',
        guiderId: guider2._id,
        assignedAgentIds: createdAgents.slice(3, 5).map((a) => a._id),
        color: '#059669',
        isActive: true,
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [77.18, 28.50],
              [77.32, 28.50],
              [77.32, 28.59],
              [77.18, 28.59],
              [77.18, 28.50],
            ],
          ],
        },
      },
    },
    { upsert: true, new: true }
  );

  console.log('\n=== JGM ONE Seed Complete ===');
  console.log(`Default password for all seeded accounts: ${DEFAULT_PASSWORD}`);
  console.log(`Admin  : ${admin.email}`);
  console.log(`Guiders: ${guider1.email}, ${guider2.email}`);
  console.log(`Agents : ${createdAgents.map((a) => a.email).join(', ')}`);
  console.log('====================================\n');

  await mongoose.connection.close();
}

seed().catch((err) => {
  console.error('[Seed] Failed:', err);
  process.exit(1);
});
