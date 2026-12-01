-- Task 3 + Expanded Hazard Categories: SafetyReports schema.
-- Constraints are enforced by the database itself, so bad data is rejected
-- even if a future code path forgets to validate.

CREATE TABLE IF NOT EXISTS SafetyReports (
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

CREATE INDEX IF NOT EXISTS idx_reports_category ON SafetyReports (category);
CREATE INDEX IF NOT EXISTS idx_reports_location ON SafetyReports (latitude, longitude);
