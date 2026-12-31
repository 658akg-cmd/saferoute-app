'use strict';
/**
 * Database layer: uses SQLite (better-sqlite3) when available, and automatically falls back
 * to a zero-dependency persistent JSON store if native compilation isn't available (e.g. on
 * restricted cloud hosts). Also auto-seeds 4 clearly-labelled DEMO reports on first run so
 * live deployments (like Render) work out of the box.
 */
const fs = require('fs');
const path = require('path');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');
const DEFAULT_DB_PATH = process.env.DB_PATH || path.join(__dirname, 'safety.db');
const FALLBACK_JSON_PATH = path.join(__dirname, 'reports-store.json');

const INITIAL_DEMO_REPORTS = [
  { category: 'poor_lighting', severity: 3, description: 'DEMO: Street lights not working on this stretch.', latitude: 12.9742, longitude: 77.6409 },
  { category: 'unsafe_traffic', severity: 4, description: 'DEMO: Fast traffic and no clear pedestrian crossing.', latitude: 12.9698, longitude: 77.6413 },
  { category: 'pothole', severity: 2, description: 'DEMO: Uneven footpath and potholes near junction.', latitude: 12.9658, longitude: 77.6404 },
  { category: 'isolated_area', severity: 3, description: 'DEMO: Quiet lane with few people after 9 PM.', latitude: 12.9624, longitude: 77.6392 },
];

function migrateIfNeeded(db) {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='SafetyReports'")
    .get();
  if (!row || !row.sql || row.sql.includes("'pothole'")) return;

  db.exec(`
    BEGIN TRANSACTION;
    CREATE TABLE SafetyReports_new (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      category    TEXT    NOT NULL
                  CHECK (category IN (
                    'poor_lighting','harassment','theft','isolated_area','unsafe_traffic',
                    'pothole','road_damage','waterlogging','road_blockage','construction','other'
                  )),
      severity    INTEGER NOT NULL CHECK (severity BETWEEN 1 AND 5),
      description TEXT    NOT NULL CHECK (length(description) BETWEEN 1 AND 500),
      latitude    REAL    NOT NULL CHECK (latitude  BETWEEN -90  AND 90),
      longitude   REAL    NOT NULL CHECK (longitude BETWEEN -180 AND 180),
      created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    INSERT INTO SafetyReports_new (id, category, severity, description, latitude, longitude, created_at)
      SELECT id, category, severity, description, latitude, longitude, created_at FROM SafetyReports;
    DROP TABLE SafetyReports;
    ALTER TABLE SafetyReports_new RENAME TO SafetyReports;
    CREATE INDEX IF NOT EXISTS idx_reports_category ON SafetyReports (category);
    CREATE INDEX IF NOT EXISTS idx_reports_location ON SafetyReports (latitude, longitude);
    COMMIT;
  `);
}

function ensureExtraColumns(db) {
  try {
    const cols = db.prepare("PRAGMA table_info(SafetyReports)").all().map((c) => c.name);
    const additions = [
      ['author_id', 'TEXT'],
      ['author_display', 'TEXT'],
      ['is_anonymous', 'INTEGER DEFAULT 0'],
      ['photo_data', 'TEXT'],
      ['photo_hash', 'TEXT'],
      ['verification_tier', 'TEXT'],
      ['presence_score', 'REAL DEFAULT 0'],
      ['elapsed_minutes', 'INTEGER'],
      ['flags', 'INTEGER DEFAULT 0'],
      ['delete_token_hash', 'TEXT'],
        ['still_there_count', 'INTEGER DEFAULT 0'],
        ['cleared_count', 'INTEGER DEFAULT 0'],
    ];
    additions.forEach(([name, spec]) => {
      if (!cols.includes(name)) {
        db.exec(`ALTER TABLE SafetyReports ADD COLUMN ${name} ${spec}`);
      }
    });
  } catch (_) {}
}

function seedIfEmpty(db) {
  try {
    const existing = db.prepare('SELECT id FROM SafetyReports ORDER BY id DESC').all();
    if (existing.length === 0) {
      const stmt = db.prepare(
        'INSERT INTO SafetyReports (category, severity, description, latitude, longitude) VALUES (?, ?, ?, ?, ?)'
      );
      for (const r of INITIAL_DEMO_REPORTS) {
        stmt.run(r.category, r.severity, r.description, r.latitude, r.longitude);
      }
    }
  } catch (_) {}
}

/**
 * Pure-JS fallback store implementing the exact subset of better-sqlite3's prepare() API
 * used by reportService.js, partBSafetyService.js, and safetyService.js.
 */
function createJsonFallbackDb(filePath = FALLBACK_JSON_PATH) {
  let state = { nextId: 1, rows: [] };
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && Array.isArray(parsed.rows)) state = parsed;
    }
  } catch (_) {}

  const persist = () => {
    try { fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8'); } catch (_) {}
  };

  const api = {
    isJsonFallback: true,
    prepare(sql) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      return {
        run(...params) {
          if (/^INSERT INTO SafetyReports/i.test(normalized)) {
            const [
              category, severity, description, latitude, longitude,
              author_id = null, author_display = null, is_anonymous = 0, photo_data = null,
              photo_hash = null, verification_tier = null, presence_score = 0, elapsed_minutes = null, delete_token_hash = null,
            ] = params;
            const row = {
              id: state.nextId++,
              category,
              severity,
              description,
              latitude,
              longitude,
              author_id,
              author_display,
              is_anonymous: is_anonymous ? 1 : 0,
              photo_data,
              photo_hash,
              verification_tier,
              presence_score,
              elapsed_minutes,
              flags: 0,
              still_there_count: 0,
              cleared_count: 0,
              delete_token_hash,
              created_at: new Date().toISOString(),
            };
            state.rows.push(row);
            persist();
            return { changes: 1, lastInsertRowid: row.id };
          }
          if (/^UPDATE SafetyReports SET flags/i.test(normalized)) {
            const id = Number(params[0]);
            const target = state.rows.find((r) => r.id === id);
            if (!target) return { changes: 0 };
            target.flags = (target.flags || 0) + 1;
            persist();
            return { changes: 1 };
          }
          if (/^UPDATE SafetyReports SET still_there_count/i.test(normalized)) {
            const id = Number(params[0]);
            const target = state.rows.find((r) => r.id === id);
            if (!target) return { changes: 0 };
            target.still_there_count = (target.still_there_count || 0) + 1;
            persist();
            return { changes: 1 };
          }
          if (/^UPDATE SafetyReports SET cleared_count/i.test(normalized)) {
            const id = Number(params[0]);
            const target = state.rows.find((r) => r.id === id);
            if (!target) return { changes: 0 };
            target.cleared_count = (target.cleared_count || 0) + 1;
            persist();
            return { changes: 1 };
          }
          if (/^DELETE FROM SafetyReports WHERE id = \?/i.test(normalized)) {
            const id = Number(params[0]);
            const before = state.rows.length;
            state.rows = state.rows.filter((r) => r.id !== id);
            if (state.rows.length !== before) {
              persist();
              return { changes: 1 };
            }
            return { changes: 0 };
          }
          return { changes: 0, lastInsertRowid: 0 };
        },
        get(...params) {
          if (/WHERE id = \?/i.test(normalized)) {
            const id = Number(params[0]);
            return state.rows.find((r) => r.id === id);
          }
          if (/WHERE photo_hash = \?/i.test(normalized)) {
            const h = String(params[0] || '');
            return state.rows.find((r) => r.photo_hash && r.photo_hash === h);
          }
          return undefined;
        },
        all(...params) {
          let out = [...state.rows];
          let idx = 0;
          if (/category = \?/i.test(normalized)) {
            const cat = params[idx++];
            out = out.filter((r) => r.category === cat);
          }
          if (/latitude BETWEEN \? AND \?/i.test(normalized)) {
            const minLat = Number(params[idx++]);
            const maxLat = Number(params[idx++]);
            const minLng = Number(params[idx++]);
            const maxLng = Number(params[idx++]);
            out = out.filter(
              (r) => r.latitude >= minLat && r.latitude <= maxLat && r.longitude >= minLng && r.longitude <= maxLng
            );
          }
          if (/ORDER BY id DESC/i.test(normalized)) {
            out.sort((a, b) => b.id - a.id);
          }
          return out;
        },
      };
    },
    close() {},
  };

  seedIfEmpty(api);
  return api;
}

function openDatabase(dbPath = DEFAULT_DB_PATH) {
  try {
    const Database = require('better-sqlite3');
    const db = new Database(dbPath);
    if (dbPath !== ':memory:') db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
    migrateIfNeeded(db);
    ensureExtraColumns(db);
    if (dbPath !== ':memory:') seedIfEmpty(db);
    return db;
  } catch (err) {
    console.warn('[db] Using built-in JSON persistence fallback:', err.message);
    return createJsonFallbackDb();
  }
}

module.exports = { openDatabase, DEFAULT_DB_PATH };
