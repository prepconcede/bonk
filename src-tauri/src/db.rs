use std::path::Path;
use std::sync::Mutex;

use rhythm_core::{
    build_report, compute_gamification, compute_history_analytics_with_modes, BeatResult,
    ExamSessionSnapshot, GamificationSummary, HistoryAnalytics, SessionPlan, SessionReport,
    SessionTrendPoint, Subdivision, TrainingMode,
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: i64,
    pub started_at: String,
    pub duration_sec: f64,
    pub min_bpm: u16,
    pub max_bpm: u16,
    pub tolerance_ms: f64,
    #[serde(default)]
    pub training_mode: TrainingMode,
    pub hit_rate: f64,
    pub mean_offset_ms: Option<f64>,
    pub std_dev_ms: Option<f64>,
    pub total_beats: usize,
    pub missed_beats: usize,
}

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Failed to create DB dir: {e}"))?;
        }
        let conn = Connection::open(path).map_err(|e| format!("Failed to open SQLite DB: {e}"))?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute_batch(
            r#"
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS device_calibrations (
                input_device TEXT NOT NULL,
                output_device TEXT NOT NULL,
                latency_ms REAL NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (input_device, output_device)
            );

            CREATE TABLE IF NOT EXISTS sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                started_at TEXT NOT NULL,
                duration_sec REAL NOT NULL,
                min_bpm INTEGER NOT NULL,
                max_bpm INTEGER NOT NULL,
                tolerance_ms REAL NOT NULL,
                training_mode TEXT NOT NULL DEFAULT 'randomBlocks',
                hit_rate REAL NOT NULL,
                mean_offset_ms REAL,
                std_dev_ms REAL,
                total_beats INTEGER NOT NULL,
                missed_beats INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS session_blocks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id INTEGER NOT NULL,
                block_index INTEGER NOT NULL,
                bpm INTEGER NOT NULL,
                subdivision TEXT NOT NULL,
                count_in_bars INTEGER NOT NULL,
                active_bars INTEGER NOT NULL,
                FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS beat_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id INTEGER NOT NULL,
                block_index INTEGER NOT NULL,
                bar_index INTEGER NOT NULL,
                beat_in_bar INTEGER NOT NULL DEFAULT 0,
                sub_index INTEGER NOT NULL DEFAULT 0,
                bpm INTEGER NOT NULL,
                subdivision TEXT NOT NULL,
                target_ms REAL NOT NULL,
                detected_ms REAL,
                delta_ms REAL,
                is_hit INTEGER NOT NULL,
                is_missed INTEGER NOT NULL,
                is_audible INTEGER NOT NULL DEFAULT 1,
                FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
            );
            "#,
        )
        .map_err(|e| format!("Failed to init DB schema: {e}"))?;
        // Safe migrations for existing databases
        let _ = conn.execute(
            "ALTER TABLE beat_events ADD COLUMN beat_in_bar INTEGER NOT NULL DEFAULT 0",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE beat_events ADD COLUMN is_audible INTEGER NOT NULL DEFAULT 1",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE sessions ADD COLUMN training_mode TEXT NOT NULL DEFAULT 'randomBlocks'",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE beat_events ADD COLUMN sub_index INTEGER NOT NULL DEFAULT 0",
            [],
        );
        Ok(())
    }

    pub fn get_calibration(
        &self,
        input_device: &str,
        output_device: &str,
    ) -> Result<Option<f64>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT latency_ms FROM device_calibrations WHERE input_device = ?1 AND output_device = ?2",
            )
            .map_err(|e| e.to_string())?;
        let result: Result<f64, _> = stmt.query_row(params![input_device, output_device], |r| r.get(0));
        match result {
            Ok(val) => Ok(Some(val)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn set_calibration(
        &self,
        input_device: &str,
        output_device: &str,
        latency_ms: f64,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            r#"
            INSERT INTO device_calibrations (input_device, output_device, latency_ms, updated_at)
            VALUES (?1, ?2, ?3, ?4)
            ON CONFLICT(input_device, output_device)
            DO UPDATE SET latency_ms = excluded.latency_ms, updated_at = excluded.updated_at
            "#,
            params![input_device, output_device, latency_ms, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn save_session(&self, plan: &SessionPlan, report: &SessionReport) -> Result<i64, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        tx.execute(
            r#"
            INSERT INTO sessions (
                started_at, duration_sec, min_bpm, max_bpm, tolerance_ms, training_mode,
                hit_rate, mean_offset_ms, std_dev_ms, total_beats, missed_beats
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
            "#,
            params![
                report.started_at,
                report.duration_sec,
                report.min_bpm,
                report.max_bpm,
                report.tolerance_ms,
                report.training_mode.as_db_str(),
                report.hit_rate,
                report.mean_offset_ms,
                report.std_dev_ms,
                report.total_beats as i64,
                report.missed_beats as i64,
            ],
        )
        .map_err(|e| e.to_string())?;

        let session_id = tx.last_insert_rowid();

        for b in &plan.blocks {
            tx.execute(
                r#"
                INSERT INTO session_blocks (
                    session_id, block_index, bpm, subdivision, count_in_bars, active_bars
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                "#,
                params![
                    session_id,
                    b.block_index as i64,
                    b.bpm,
                    b.subdivision.label(),
                    b.count_in_bars,
                    b.active_bars,
                ],
            )
            .map_err(|e| e.to_string())?;
        }

        for ev in &report.beats {
            tx.execute(
                r#"
                INSERT INTO beat_events (
                    session_id, block_index, bar_index, beat_in_bar, sub_index, bpm, subdivision,
                    target_ms, detected_ms, delta_ms, is_hit, is_missed, is_audible
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                "#,
                params![
                    session_id,
                    ev.block_index as i64,
                    ev.bar_index,
                    ev.beat_in_bar,
                    ev.sub_index,
                    ev.bpm,
                    ev.subdivision.label(),
                    ev.target_ms,
                    ev.detected_ms,
                    ev.delta_ms,
                    if ev.is_hit { 1 } else { 0 },
                    if ev.is_missed { 1 } else { 0 },
                    if ev.is_audible { 1 } else { 0 },
                ],
            )
            .map_err(|e| e.to_string())?;
        }

        tx.commit().map_err(|e| e.to_string())?;
        Ok(session_id)
    }

    pub fn list_sessions(&self) -> Result<Vec<SessionSummary>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                r#"
                SELECT id, started_at, duration_sec, min_bpm, max_bpm, tolerance_ms, training_mode,
                       hit_rate, mean_offset_ms, std_dev_ms, total_beats, missed_beats
                FROM sessions
                ORDER BY id DESC
                LIMIT 100
                "#,
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                let mode_str: String = row.get(6)?;
                Ok(SessionSummary {
                    id: row.get(0)?,
                    started_at: row.get(1)?,
                    duration_sec: row.get(2)?,
                    min_bpm: row.get(3)?,
                    max_bpm: row.get(4)?,
                    tolerance_ms: row.get(5)?,
                    training_mode: TrainingMode::from_db_str(&mode_str),
                    hit_rate: row.get(7)?,
                    mean_offset_ms: row.get(8)?,
                    std_dev_ms: row.get(9)?,
                    total_beats: row.get::<_, i64>(10)? as usize,
                    missed_beats: row.get::<_, i64>(11)? as usize,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn get_session_report(&self, session_id: i64) -> Result<Option<SessionReport>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                r#"
                SELECT started_at, duration_sec, min_bpm, max_bpm, tolerance_ms, training_mode
                FROM sessions WHERE id = ?1
                "#,
            )
            .map_err(|e| e.to_string())?;

        let header: Result<(String, f64, u16, u16, f64, String), _> =
            stmt.query_row(params![session_id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
            });

        let (started_at, duration_sec, min_bpm, max_bpm, tolerance_ms, mode_str) = match header {
            Ok(h) => h,
            Err(rusqlite::Error::QueryReturnedNoRows) => return Ok(None),
            Err(e) => return Err(e.to_string()),
        };
        let training_mode = TrainingMode::from_db_str(&mode_str);

        let mut b_stmt = conn
            .prepare(
                r#"
                SELECT block_index, bar_index, beat_in_bar, sub_index, bpm, subdivision, target_ms,
                       detected_ms, delta_ms, is_hit, is_missed, is_audible
                FROM beat_events
                WHERE session_id = ?1
                ORDER BY id ASC
                "#,
            )
            .map_err(|e| e.to_string())?;

        let rows = b_stmt
            .query_map(params![session_id], |row| {
                let sub_str: String = row.get(5)?;
                let sub = Subdivision::from_label(&sub_str).unwrap_or(Subdivision::Quarter);
                Ok(BeatResult {
                    block_index: row.get::<_, i64>(0)? as usize,
                    bar_index: row.get(1)?,
                    beat_in_bar: row.get(2)?,
                    sub_index: row.get(3)?,
                    bpm: row.get(4)?,
                    subdivision: sub,
                    target_ms: row.get(6)?,
                    detected_ms: row.get(7)?,
                    delta_ms: row.get(8)?,
                    is_hit: row.get::<_, i64>(9)? != 0,
                    is_missed: row.get::<_, i64>(10)? != 0,
                    is_audible: row.get::<_, i64>(11)? != 0,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut beats = Vec::new();
        for r in rows {
            beats.push(r.map_err(|e| e.to_string())?);
        }

        Ok(Some(build_report(
            Some(session_id),
            started_at,
            duration_sec,
            min_bpm,
            max_bpm,
            tolerance_ms,
            training_mode,
            beats,
        )))
    }

    pub fn delete_session(&self, session_id: i64) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM sessions WHERE id = ?1", params![session_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn clear_all_sessions(&self) -> Result<usize, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM beat_events", [])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM session_blocks", [])
            .map_err(|e| e.to_string())?;
        let deleted = tx
            .execute("DELETE FROM sessions", [])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(deleted)
    }

    pub fn get_history_analytics(
        &self,
        limit_sessions: usize,
        only_downbeats: bool,
    ) -> Result<HistoryAnalytics, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let lim = limit_sessions.clamp(1, 100) as i64;

        let mut s_stmt = conn
            .prepare(
                r#"
                SELECT id, started_at, training_mode, hit_rate, mean_offset_ms, std_dev_ms, total_beats
                FROM sessions
                ORDER BY id DESC
                LIMIT ?1
                "#,
            )
            .map_err(|e| e.to_string())?;

        let s_rows = s_stmt
            .query_map(params![lim], |row| {
                let mode_str: String = row.get(2)?;
                Ok(SessionTrendPoint {
                    session_id: row.get(0)?,
                    started_at: row.get(1)?,
                    training_mode: TrainingMode::from_db_str(&mode_str),
                    hit_rate: row.get(3)?,
                    mean_offset_ms: row.get(4)?,
                    std_dev_ms: row.get(5)?,
                    total_beats: row.get::<_, i64>(6)? as usize,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut trend = Vec::new();
        for r in s_rows {
            trend.push(r.map_err(|e| e.to_string())?);
        }
        // Chronological order (oldest -> newest) for trend chart
        trend.reverse();

        if trend.is_empty() {
            return Ok(compute_history_analytics_with_modes(trend, &[]));
        }

        let mut b_stmt = conn
            .prepare(
                r#"
                SELECT s.training_mode, b.block_index, b.bar_index, b.beat_in_bar, b.sub_index, b.bpm, b.subdivision,
                       b.target_ms, b.detected_ms, b.delta_ms, b.is_hit, b.is_missed, b.is_audible
                FROM beat_events b
                JOIN sessions s ON s.id = b.session_id
                WHERE b.session_id IN (
                    SELECT id FROM sessions ORDER BY id DESC LIMIT ?1
                )
                ORDER BY b.id ASC
                "#,
            )
            .map_err(|e| e.to_string())?;

        let b_rows = b_stmt
            .query_map(params![lim], |row| {
                let mode_str: String = row.get(0)?;
                let sub_str: String = row.get(6)?;
                let sub = Subdivision::from_label(&sub_str).unwrap_or(Subdivision::Quarter);
                Ok((
                    TrainingMode::from_db_str(&mode_str),
                    BeatResult {
                        block_index: row.get::<_, i64>(1)? as usize,
                        bar_index: row.get(2)?,
                        beat_in_bar: row.get(3)?,
                        sub_index: row.get(4)?,
                        bpm: row.get(5)?,
                        subdivision: sub,
                        target_ms: row.get(7)?,
                        detected_ms: row.get(8)?,
                        delta_ms: row.get(9)?,
                        is_hit: row.get::<_, i64>(10)? != 0,
                        is_missed: row.get::<_, i64>(11)? != 0,
                        is_audible: row.get::<_, i64>(12)? != 0,
                    },
                ))
            })
            .map_err(|e| e.to_string())?;

        let mut beats_with_mode = Vec::new();
        for r in b_rows {
            beats_with_mode.push(r.map_err(|e| e.to_string())?);
        }

        let has_subdivision_data = beats_with_mode.iter().any(|(_, b)| b.sub_index > 0);
        if only_downbeats {
            beats_with_mode.retain(|(_, b)| b.sub_index == 0);
        }

        let mut analytics = compute_history_analytics_with_modes(trend, &beats_with_mode);
        analytics.has_subdivision_data = has_subdivision_data;
        Ok(analytics)
    }

    pub fn get_gamification_summary(&self) -> Result<GamificationSummary, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                r#"
                SELECT
                    s.started_at,
                    s.training_mode,
                    s.min_bpm,
                    s.max_bpm,
                    s.tolerance_ms,
                    s.hit_rate,
                    s.total_beats,
                    COALESCE(SUM(CASE WHEN b.is_hit = 1 THEN 1 ELSE 0 END), 0) AS hits,
                    COALESCE(SUM(CASE WHEN b.is_audible = 0 THEN 1 ELSE 0 END), 0) AS silent_beats,
                    COALESCE(SUM(CASE WHEN b.is_audible = 0 AND b.is_hit = 1 THEN 1 ELSE 0 END), 0) AS silent_hits,
                    COALESCE(SUM(CASE WHEN b.subdivision IN ('1/32', '1/32T') THEN 1 ELSE 0 END), 0) AS fast_beats,
                    COALESCE(SUM(CASE WHEN b.subdivision IN ('1/32', '1/32T') AND b.is_hit = 1 THEN 1 ELSE 0 END), 0) AS fast_hits
                FROM sessions s
                LEFT JOIN beat_events b ON b.session_id = s.id
                GROUP BY s.id
                ORDER BY s.id ASC
                "#,
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                let started_at: String = row.get(0)?;
                let date_ymd = chrono::DateTime::parse_from_rfc3339(&started_at)
                    .map(|dt| dt.with_timezone(&chrono::Local).format("%Y-%m-%d").to_string())
                    .unwrap_or_else(|_| started_at.chars().take(10).collect());
                let mode_str: String = row.get(1)?;
                Ok(ExamSessionSnapshot {
                    date_ymd,
                    training_mode: TrainingMode::from_db_str(&mode_str),
                    min_bpm: row.get(2)?,
                    max_bpm: row.get(3)?,
                    tolerance_ms: row.get(4)?,
                    hit_rate: row.get(5)?,
                    total_beats: row.get::<_, i64>(6)? as usize,
                    hits: row.get::<_, i64>(7)? as usize,
                    silent_beats: row.get::<_, i64>(8)? as usize,
                    silent_hits: row.get::<_, i64>(9)? as usize,
                    fast_sub_beats: row.get::<_, i64>(10)? as usize,
                    fast_sub_hits: row.get::<_, i64>(11)? as usize,
                })
            })
            .map_err(|e| e.to_string())?;

        let mut snapshots = Vec::new();
        for r in rows {
            snapshots.push(r.map_err(|e| e.to_string())?);
        }

        let today_ymd = chrono::Local::now().format("%Y-%m-%d").to_string();
        Ok(compute_gamification(&snapshots, &today_ymd))
    }
}
