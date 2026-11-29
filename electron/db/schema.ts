/**
 * SQLite スキーマ定義とマイグレーション（PRAGMA user_version で管理）
 */
import type { DatabaseSync } from 'node:sqlite';

const MIGRATIONS: string[] = [
  // ---- v1: 初期スキーマ ----
  `
  CREATE TABLE schools (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    school_code     TEXT    NOT NULL UNIQUE,
    name            TEXT    NOT NULL,
    short_names     TEXT    NOT NULL DEFAULT '',
    default_amount  INTEGER,
    created_at      TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE students (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    fiscal_year      INTEGER NOT NULL,
    school_id        INTEGER NOT NULL REFERENCES schools(id),
    class_name       TEXT    NOT NULL,
    class_order      INTEGER NOT NULL DEFAULT 0,
    attendance_no    INTEGER NOT NULL,
    name             TEXT    NOT NULL,
    norm_name        TEXT    NOT NULL,
    kana             TEXT,
    expected_amount  INTEGER,
    memo             TEXT,
    UNIQUE (fiscal_year, school_id, class_name, attendance_no)
  );
  CREATE INDEX idx_students_school ON students(fiscal_year, school_id, class_order, attendance_no);
  CREATE INDEX idx_students_norm   ON students(norm_name);

  CREATE TABLE payments (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    fiscal_year        INTEGER NOT NULL,
    school_id          INTEGER REFERENCES schools(id)  ON DELETE SET NULL,
    student_id         INTEGER REFERENCES students(id) ON DELETE SET NULL,
    ocr_school_name    TEXT,
    ocr_class_text     TEXT,
    ocr_name           TEXT,
    ocr_amount         INTEGER,
    ocr_billed_amount  INTEGER,
    ocr_payment_date   TEXT,
    paid_amount        INTEGER,
    payment_date       TEXT,
    pdf_path           TEXT,
    pdf_page_no        INTEGER,
    crop_name_path     TEXT,
    crop_amount_path   TEXT,
    status             TEXT    NOT NULL DEFAULT 'NEEDS_REVIEW'
                       CHECK (status IN ('AUTO_MATCH','NEEDS_REVIEW','APPROVED','IGNORED')),
    review_reason      TEXT,
    memo               TEXT,
    created_at         TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
    approved_at        TEXT
  );
  CREATE INDEX idx_payments_status  ON payments(fiscal_year, status);
  CREATE INDEX idx_payments_student ON payments(student_id);
  CREATE INDEX idx_payments_school  ON payments(fiscal_year, school_id);

  CREATE TABLE student_aliases (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id  INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    norm_alias  TEXT    NOT NULL,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
    UNIQUE (student_id, norm_alias)
  );
  CREATE INDEX idx_aliases_alias ON student_aliases(norm_alias);

  CREATE VIEW v_student_payment_summary AS
  SELECT
    s.id                                              AS student_id,
    s.fiscal_year                                     AS fiscal_year,
    s.school_id                                       AS school_id,
    sc.school_code                                    AS school_code,
    sc.name                                           AS school_name,
    s.class_name                                      AS class_name,
    s.class_order                                     AS class_order,
    s.attendance_no                                   AS attendance_no,
    s.name                                            AS name,
    s.kana                                            AS kana,
    s.memo                                            AS memo,
    COALESCE(s.expected_amount, sc.default_amount)    AS expected_amount,
    COALESCE(p.total_paid, 0)                         AS total_paid,
    COALESCE(p.total_paid, 0)
      - COALESCE(s.expected_amount, sc.default_amount, 0) AS diff_amount,
    p.latest_payment_date                             AS latest_payment_date,
    COALESCE(p.payment_count, 0)                      AS payment_count,
    CASE
      WHEN COALESCE(p.payment_count, 0) = 0 THEN '未納'
      WHEN COALESCE(s.expected_amount, sc.default_amount) IS NULL THEN '入金済'
      WHEN p.total_paid = COALESCE(s.expected_amount, sc.default_amount) THEN '入金済'
      ELSE '過不足あり'
    END                                               AS payment_status,
    p.payment_memos                                   AS payment_memos
  FROM students s
  JOIN schools sc ON sc.id = s.school_id
  LEFT JOIN (
    SELECT student_id,
           SUM(COALESCE(paid_amount, 0))       AS total_paid,
           MAX(payment_date)                   AS latest_payment_date,
           COUNT(*)                            AS payment_count,
           GROUP_CONCAT(NULLIF(memo, ''), ' / ') AS payment_memos
    FROM payments
    WHERE status = 'APPROVED' AND student_id IS NOT NULL
    GROUP BY student_id
  ) p ON p.student_id = s.id;
  `,
  // ---- v2: 学校別振込用紙レイアウトテンプレート ----
  `
  CREATE TABLE school_templates (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    school_id         INTEGER NOT NULL UNIQUE REFERENCES schools(id) ON DELETE CASCADE,
    sample_image_path TEXT,
    layout_json       TEXT    NOT NULL,
    ocr_hint          TEXT,
    updated_at        TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
  );
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export function migrate(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  let version = row.user_version;
  while (version < MIGRATIONS.length) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[version]);
      version += 1;
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}
