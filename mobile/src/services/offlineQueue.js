import * as SQLite from 'expo-sqlite';

let dbInstance = null;

function getDb() {
  if (!dbInstance) {
    dbInstance = SQLite.openDatabaseSync('jgm_fieldforce_offline.db');
    try {
      dbInstance.execSync('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    } catch {
      // ignore pragma errors on older SQLite builds
    }
    dbInstance.execSync(`
      CREATE TABLE IF NOT EXISTS gps_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        userId TEXT,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        accuracy REAL,
        speed REAL,
        heading REAL,
        battery INTEGER,
        recordedAt TEXT NOT NULL,
        createdAt INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gps_queue_recorded ON gps_queue(recordedAt);
    `);
    // Safe migration for existing installs created before userId column existed
    try {
      const cols = dbInstance.getAllSync('PRAGMA table_info(gps_queue)');
      if (!cols.some((c) => c.name === 'userId')) {
        dbInstance.execSync('ALTER TABLE gps_queue ADD COLUMN userId TEXT;');
      }
    } catch {
      // ignore if already migrated
    }
  }
  return dbInstance;
}

export function enqueueLocationPoints(points, userId = null) {
  if (!Array.isArray(points) || points.length === 0) return;
  try {
    const db = getDb();
    const now = Date.now();
    db.withTransactionSync(() => {
      const stmt = db.prepareSync(
        'INSERT INTO gps_queue (userId, lat, lng, accuracy, speed, heading, battery, recordedAt, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      try {
        for (const pt of points) {
          stmt.executeSync([
            userId || pt.userId || null,
            pt.lat,
            pt.lng,
            pt.accuracy ?? null,
            pt.speed ?? 0,
            pt.heading ?? null,
            pt.battery ?? null,
            pt.recordedAt,
            now,
          ]);
        }
      } finally {
        stmt.finalizeSync();
      }
    });

    // Cap SQLite queue at 10,000 points so prolonged offline periods never bloat device storage
    const countRow = db.getFirstSync('SELECT COUNT(*) as total FROM gps_queue');
    if (countRow && countRow.total > 10000) {
      const excess = countRow.total - 10000;
      db.runSync(
        'DELETE FROM gps_queue WHERE id IN (SELECT id FROM gps_queue ORDER BY recordedAt ASC LIMIT ?)',
        [excess]
      );
    }
  } catch (err) {
    console.warn('[OfflineQueue] Enqueue error:', err?.message);
  }
}

export function peekQueuedLocations(limit = 50, userId = null) {
  try {
    const db = getDb();
    if (userId) {
      return db.getAllSync(
        'SELECT id, userId, lat, lng, accuracy, speed, heading, battery, recordedAt FROM gps_queue WHERE userId = ? OR userId IS NULL ORDER BY recordedAt ASC LIMIT ?',
        [userId, limit]
      );
    }
    return db.getAllSync(
      'SELECT id, userId, lat, lng, accuracy, speed, heading, battery, recordedAt FROM gps_queue ORDER BY recordedAt ASC LIMIT ?',
      [limit]
    );
  } catch (err) {
    console.warn('[OfflineQueue] Peek error:', err?.message);
    return [];
  }
}

export function deleteQueuedLocations(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  try {
    const db = getDb();
    const placeholders = ids.map(() => '?').join(',');
    db.runSync(`DELETE FROM gps_queue WHERE id IN (${placeholders})`, ids);
  } catch (err) {
    console.warn('[OfflineQueue] Delete error:', err?.message);
  }
}

export function getQueuedLocationCount(userId = null) {
  try {
    const db = getDb();
    if (userId) {
      const row = db.getFirstSync(
        'SELECT COUNT(*) as total FROM gps_queue WHERE userId = ? OR userId IS NULL',
        [userId]
      );
      return row?.total || 0;
    }
    const row = db.getFirstSync('SELECT COUNT(*) as total FROM gps_queue');
    return row?.total || 0;
  } catch {
    return 0;
  }
}

export function clearQueuedLocationsForOtherUsers(activeUserId) {
  if (!activeUserId) return;
  try {
    const db = getDb();
    db.runSync('DELETE FROM gps_queue WHERE userId IS NOT NULL AND userId != ?', [activeUserId]);
  } catch {
    // ignore
  }
}

export function clearQueuedLocations() {
  try {
    const db = getDb();
    db.runSync('DELETE FROM gps_queue');
  } catch {
    // ignore
  }
}
