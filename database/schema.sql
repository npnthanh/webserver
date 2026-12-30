-- EMS local database for XAMPP / MariaDB 10.4+
-- Safe to run repeatedly: objects use IF NOT EXISTS and reference rows use INSERT IGNORE.

CREATE DATABASE IF NOT EXISTS ems_local
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE ems_local;
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS accounts (
  id VARCHAR(64) NOT NULL,
  username VARCHAR(100) NOT NULL,
  email VARCHAR(255) NOT NULL,
  full_name VARCHAR(150) NULL,
  phone VARCHAR(40) NULL,
  role VARCHAR(80) NOT NULL,
  password_hash CHAR(64) NOT NULL,
  created_at DATE NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_accounts_username (username),
  UNIQUE KEY uq_accounts_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS projects (
  id VARCHAR(64) NOT NULL,
  initials VARCHAR(8) NOT NULL,
  accent CHAR(7) NOT NULL,
  name VARCHAR(255) NOT NULL,
  customer VARCHAR(255) NOT NULL,
  status VARCHAR(30) NOT NULL,
  start_date DATE NOT NULL,
  contact_name VARCHAR(150) NULL,
  phone VARCHAR(40) NULL,
  email VARCHAR(255) NULL,
  address VARCHAR(500) NULL,
  logo_url MEDIUMTEXT NULL,
  PRIMARY KEY (id),
  KEY idx_projects_status (status),
  KEY idx_projects_customer (customer)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS account_projects (
  account_id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  PRIMARY KEY (account_id, project_id),
  KEY idx_account_projects_project (project_id),
  CONSTRAINT fk_account_projects_account
    FOREIGN KEY (account_id) REFERENCES accounts (id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_account_projects_project
    FOREIGN KEY (project_id) REFERENCES projects (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS logo_url MEDIUMTEXT NULL AFTER address;

CREATE TABLE IF NOT EXISTS meter_types (
  name VARCHAR(100) NOT NULL,
  description VARCHAR(255) NOT NULL,
  icon VARCHAR(30) NOT NULL,
  color VARCHAR(20) NULL,
  builtin TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_meter_types (
  project_id VARCHAR(64) NOT NULL,
  meter_type_name VARCHAR(100) NOT NULL,
  PRIMARY KEY (project_id, meter_type_name),
  CONSTRAINT fk_project_meter_types_project
    FOREIGN KEY (project_id) REFERENCES projects (id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_project_meter_types_type
    FOREIGN KEY (meter_type_name) REFERENCES meter_types (name)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS customer_accounts (
  id VARCHAR(64) NOT NULL,
  username VARCHAR(100) NOT NULL,
  email VARCHAR(255) NOT NULL,
  display_name VARCHAR(255) NOT NULL,
  role VARCHAR(60) NOT NULL DEFAULT 'Admin',
  project_id VARCHAR(64) NOT NULL,
  password_hash CHAR(64) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_customer_accounts_username (username),
  UNIQUE KEY uq_customer_accounts_email (email),
  KEY idx_customer_accounts_project (project_id),
  CONSTRAINT fk_customer_accounts_project
    FOREIGN KEY (project_id) REFERENCES projects (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE customer_accounts
  ADD COLUMN IF NOT EXISTS role VARCHAR(60) NOT NULL DEFAULT 'Admin' AFTER display_name;
ALTER TABLE customer_accounts
  ADD INDEX IF NOT EXISTS idx_customer_accounts_project (project_id);
ALTER TABLE customer_accounts
  DROP INDEX IF EXISTS uq_customer_accounts_project;

CREATE TABLE IF NOT EXISTS devices (
  id VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  serial_number VARCHAR(150) NOT NULL,
  brand_model VARCHAR(255) NOT NULL,
  brand VARCHAR(120) NOT NULL,
  device_type VARCHAR(120) NOT NULL,
  category VARCHAR(120) NULL,
  kind VARCHAR(30) NOT NULL,
  status VARCHAR(30) NOT NULL,
  last_sync_label VARCHAR(80) NOT NULL,
  protocol VARCHAR(80) NULL,
  notes TEXT NULL,
  image MEDIUMTEXT NULL,
  extra_fields JSON NULL,
  registers JSON NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_devices_serial_number (serial_number),
  KEY idx_devices_status (status),
  KEY idx_devices_kind (kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE devices
  ADD COLUMN IF NOT EXISTS category VARCHAR(120) NULL AFTER device_type;
ALTER TABLE devices
  MODIFY COLUMN image MEDIUMTEXT NULL;

CREATE TABLE IF NOT EXISTS meter_points (
  id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  code VARCHAR(100) NOT NULL,
  device_type VARCHAR(150) NOT NULL,
  parent_id VARCHAR(64) NULL,
  utility VARCHAR(100) NOT NULL,
  device_id VARCHAR(64) NULL,
  serial_number VARCHAR(150) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_meter_points_project_code (project_id, code),
  KEY idx_meter_points_parent (parent_id),
  KEY idx_meter_points_utility (project_id, utility),
  KEY idx_meter_points_serial (serial_number),
  CONSTRAINT fk_meter_points_project
    FOREIGN KEY (project_id) REFERENCES projects (id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_meter_points_parent
    FOREIGN KEY (parent_id) REFERENCES meter_points (id)
    ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT fk_meter_points_device
    FOREIGN KEY (device_id) REFERENCES devices (id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE meter_points
  ADD COLUMN IF NOT EXISTS serial_number VARCHAR(150) NULL AFTER device_id;
ALTER TABLE meter_points
  ADD INDEX IF NOT EXISTS idx_meter_points_serial (serial_number);

CREATE TABLE IF NOT EXISTS emission_factor_groups (
  id VARCHAR(100) NOT NULL,
  name VARCHAR(500) NOT NULL,
  source VARCHAR(500) NOT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS emission_factor_gases (
  group_id VARCHAR(100) NOT NULL,
  gas_key VARCHAR(10) NOT NULL,
  gas_label VARCHAR(20) NOT NULL,
  factor_value DECIMAL(18,6) NOT NULL,
  unit VARCHAR(80) NOT NULL,
  PRIMARY KEY (group_id, gas_key),
  CONSTRAINT fk_emission_factor_gases_group
    FOREIGN KEY (group_id) REFERENCES emission_factor_groups (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ghg_emission_sources (
  id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  scope_id TINYINT UNSIGNED NOT NULL,
  name VARCHAR(255) NOT NULL,
  input_method VARCHAR(30) NOT NULL,
  factor_group_id VARCHAR(100) NULL,
  gas_key VARCHAR(10) NULL,
  factor_value DECIMAL(18,6) NOT NULL DEFAULT 0,
  formula VARCHAR(500) NOT NULL,
  applied_at DATE NOT NULL,
  meter_point_id VARCHAR(64) NULL,
  manual_value DECIMAL(18,6) NULL,
  manual_unit VARCHAR(40) NULL,
  tons_co2e DECIMAL(18,6) NULL,
  PRIMARY KEY (id),
  KEY idx_ghg_sources_project_scope (project_id, scope_id),
  CONSTRAINT fk_ghg_sources_project
    FOREIGN KEY (project_id) REFERENCES projects (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE ghg_emission_sources
  ADD COLUMN IF NOT EXISTS meter_point_id VARCHAR(64) NULL AFTER applied_at;

ALTER TABLE ghg_emission_sources
  ADD COLUMN IF NOT EXISTS multipliers_json JSON NULL AFTER formula;

ALTER TABLE ghg_emission_sources
  ADD COLUMN IF NOT EXISTS manual_value DECIMAL(18,6) NULL AFTER meter_point_id;

ALTER TABLE ghg_emission_sources
  ADD COLUMN IF NOT EXISTS manual_unit VARCHAR(40) NULL AFTER manual_value;

ALTER TABLE ghg_emission_sources
  ADD COLUMN IF NOT EXISTS manual_monthly_json JSON NULL AFTER manual_unit;

-- Biến số liệu A, B, C… và các dòng nhập theo tháng ({"YYYY-MM": [{"A": 1, "B": 2}, …]})
ALTER TABLE ghg_emission_sources
  ADD COLUMN IF NOT EXISTS variables_json LONGTEXT NULL AFTER manual_monthly_json;

ALTER TABLE ghg_emission_sources
  ADD COLUMN IF NOT EXISTS manual_entries_json LONGTEXT NULL AFTER variables_json;

-- Bản sao hệ số phát thải lúc áp dụng ({"groupName": "...", "gases": [...]}): sửa / xóa thư viện không ảnh hưởng.
ALTER TABLE ghg_emission_sources
  ADD COLUMN IF NOT EXISTS factor_snapshot_json LONGTEXT NULL AFTER manual_entries_json;

CREATE TABLE IF NOT EXISTS alert_recipients (
  id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  name VARCHAR(150) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(40) NOT NULL,
  channels VARCHAR(100) NULL,
  PRIMARY KEY (id),
  KEY idx_alert_recipients_project (project_id),
  CONSTRAINT fk_alert_recipients_project
    FOREIGN KEY (project_id) REFERENCES projects (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS alert_events (
  id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  meter_point_id VARCHAR(64) NULL,
  occurred_at DATETIME NOT NULL,
  parameter_name VARCHAR(100) NOT NULL,
  value DECIMAL(18,6) NOT NULL,
  unit VARCHAR(40) NULL,
  severity VARCHAR(30) NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'open',
  note TEXT NULL,
  category VARCHAR(40) NULL,
  message VARCHAR(500) NULL,
  threshold_value DECIMAL(18,6) NULL,
  acknowledged_by VARCHAR(150) NULL,
  acknowledged_at DATETIME NULL,
  last_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_alert_events_project_time (project_id, occurred_at),
  KEY idx_alert_events_point (meter_point_id, parameter_name, occurred_at),
  CONSTRAINT fk_alert_events_project
    FOREIGN KEY (project_id) REFERENCES projects (id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_alert_events_meter_point
    FOREIGN KEY (meter_point_id) REFERENCES meter_points (id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE alert_events ADD COLUMN IF NOT EXISTS category VARCHAR(40) NULL AFTER note;
ALTER TABLE alert_events ADD COLUMN IF NOT EXISTS message VARCHAR(500) NULL AFTER category;
ALTER TABLE alert_events ADD COLUMN IF NOT EXISTS threshold_value DECIMAL(18,6) NULL AFTER message;
ALTER TABLE alert_events ADD COLUMN IF NOT EXISTS acknowledged_by VARCHAR(150) NULL AFTER threshold_value;
ALTER TABLE alert_events ADD COLUMN IF NOT EXISTS acknowledged_at DATETIME NULL AFTER acknowledged_by;
-- Một lần vượt ngưỡng = một dòng: occurred_at là lúc bắt đầu, last_at là lần đo vượt gần nhất (trống = mới một lần đo).
ALTER TABLE alert_events ADD COLUMN IF NOT EXISTS last_at DATETIME NULL AFTER acknowledged_at;
ALTER TABLE alert_events ADD INDEX IF NOT EXISTS idx_alert_events_point (meter_point_id, parameter_name, occurred_at);

CREATE TABLE IF NOT EXISTS meter_readings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  meter_point_id VARCHAR(64) NOT NULL,
  recorded_at DATETIME NOT NULL,
  metric VARCHAR(80) NOT NULL,
  value DECIMAL(20,8) NOT NULL,
  unit VARCHAR(40) NULL,
  quality VARCHAR(30) NOT NULL DEFAULT 'good',
  PRIMARY KEY (id),
  UNIQUE KEY uq_meter_readings_sample (meter_point_id, recorded_at, metric),
  KEY idx_meter_readings_time (meter_point_id, recorded_at),
  CONSTRAINT fk_meter_readings_meter_point
    FOREIGN KEY (meter_point_id) REFERENCES meter_points (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS diagram_states (
  project_id VARCHAR(64) NOT NULL,
  utility VARCHAR(100) NOT NULL,
  positions JSON NOT NULL,
  viewport JSON NULL,
  displays JSON NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (project_id, utility),
  CONSTRAINT fk_diagram_states_project
    FOREIGN KEY (project_id) REFERENCES projects (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE diagram_states ADD COLUMN IF NOT EXISTS displays JSON NULL AFTER viewport;

CREATE TABLE IF NOT EXISTS project_settings (
  project_id VARCHAR(64) NOT NULL,
  payload JSON NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (project_id),
  CONSTRAINT fk_project_settings_project
    FOREIGN KEY (project_id) REFERENCES projects (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(100) NOT NULL,
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash CHAR(64) NOT NULL,
  portal VARCHAR(20) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NULL,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (token_hash),
  KEY idx_auth_sessions_expiry (expires_at),
  KEY idx_auth_sessions_user (portal, user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Reference rows only. Demo projects, devices, accounts, and telemetry are not seeded.
DELETE FROM accounts WHERE id IN ('acc-2', 'acc-3', 'acc-4', 'acc-5', 'acc-6', 'acc-7', 'acc-8', 'acc-9', 'acc-10', 'acc-11', 'acc-12');

INSERT IGNORE INTO accounts (id, username, email, role, password_hash, created_at) VALUES
  ('acc-1', 'admin_system', 'admin@ems-precision.com', 'Admin', SHA2('123456', 256), '2024-01-01');

UPDATE accounts SET role = 'Admin' WHERE id = 'acc-1' OR username = 'admin_system' OR role = 'Quản trị viên';
UPDATE accounts SET role = 'Manage' WHERE role NOT IN ('Admin', 'Manage');

INSERT IGNORE INTO meter_types (name, description, icon, builtin) VALUES
  ('Điện', 'Điện năng, công suất, chất lượng điện', 'bolt', 1),
  ('Nước', 'Lưu lượng và sản lượng nước', 'drop', 1),
  ('Nhiệt', 'Nhiệt độ và năng lượng nhiệt', 'thermo', 1),
  ('Hơi', 'Áp suất và lưu lượng hơi', 'steam', 1),
  ('Khí nén', 'Lưu lượng và áp suất khí nén', 'air', 0);

INSERT IGNORE INTO emission_factor_groups (id, name, source) VALUES
  ('do-industry', 'Hệ số phát thải của DO trong công nghiệp sản xuất và xây dựng*', 'Quyết định số 2626/QĐ-BTNMT ngày 10/10/2022, Phụ lục I'),
  ('do-road', 'Hệ số phát thải của dầu DO trong phương tiện vận chuyển đường bộ*', 'Quyết định số 2626/QĐ-BTNMT ngày 10/10/2022, Phụ lục I'),
  ('gasoline-road', 'Hệ số phát thải của xăng trong phương tiện vận chuyển đường bộ*', 'Quyết định số 2626/QĐ-BTNMT ngày 10/10/2022, Phụ lục I'),
  ('lpg-industry', 'Hệ số phát thải của LPG trong công nghiệp*', 'Quyết định số 2626/QĐ-BTNMT ngày 10/10/2022, Phụ lục I'),
  ('natural-gas', 'Hệ số phát thải của khí tự nhiên*', 'Quyết định số 2626/QĐ-BTNMT ngày 10/10/2022, Phụ lục I'),
  ('anthracite', 'Hệ số phát thải của than antraxit*', 'Quyết định số 2626/QĐ-BTNMT ngày 10/10/2022, Phụ lục I');

INSERT IGNORE INTO emission_factor_gases (group_id, gas_key, gas_label, factor_value, unit) VALUES
  ('do-industry', 'co2', 'CO₂', 74100, 'kg CO₂/TJ'), ('do-industry', 'ch4', 'CH₄', 3, 'kg CH₄/TJ'), ('do-industry', 'n2o', 'N₂O', 0.6, 'kg N₂O/TJ'),
  ('do-road', 'co2', 'CO₂', 74100, 'kg CO₂/TJ'), ('do-road', 'ch4', 'CH₄', 3.9, 'kg CH₄/TJ'), ('do-road', 'n2o', 'N₂O', 3.9, 'kg N₂O/TJ'),
  ('gasoline-road', 'co2', 'CO₂', 69300, 'kg CO₂/TJ'), ('gasoline-road', 'ch4', 'CH₄', 33, 'kg CH₄/TJ'), ('gasoline-road', 'n2o', 'N₂O', 3.2, 'kg N₂O/TJ'),
  ('lpg-industry', 'co2', 'CO₂', 63100, 'kg CO₂/TJ'), ('lpg-industry', 'ch4', 'CH₄', 1, 'kg CH₄/TJ'), ('lpg-industry', 'n2o', 'N₂O', 0.1, 'kg N₂O/TJ'),
  ('natural-gas', 'co2', 'CO₂', 56100, 'kg CO₂/TJ'), ('natural-gas', 'ch4', 'CH₄', 1, 'kg CH₄/TJ'), ('natural-gas', 'n2o', 'N₂O', 0.1, 'kg N₂O/TJ'),
  ('anthracite', 'co2', 'CO₂', 98300, 'kg CO₂/TJ'), ('anthracite', 'ch4', 'CH₄', 1, 'kg CH₄/TJ'), ('anthracite', 'n2o', 'N₂O', 1.5, 'kg N₂O/TJ');

INSERT IGNORE INTO schema_migrations (version) VALUES ('2026-09-14-ems-initial-schema');

CREATE TABLE IF NOT EXISTS gateway_devices (
  gateway_id VARCHAR(64) NOT NULL,
  protocol_version VARCHAR(20) NULL,
  internet CHAR(1) NULL,
  gateway_temperature VARCHAR(64) NULL,
  gateway_humidity VARCHAR(64) NULL,
  packet_number VARCHAR(64) NULL,
  meter_type CHAR(1) NULL,
  meter_model VARCHAR(191) NULL,
  meter_id VARCHAR(191) NULL,
  last_reading_time VARCHAR(64) NULL,
  last_is_replay TINYINT(1) NULL,
  last_error INT NULL,
  last_values JSON NULL,
  last_disposition VARCHAR(32) NULL,
  last_seen_at VARCHAR(40) NULL,
  wifi_ssid VARCHAR(191) NULL,
  wifi_password VARCHAR(191) NULL,
  time_update_seconds INT NOT NULL DEFAULT 30,
  gateway_rssi VARCHAR(64) NULL,
  PRIMARY KEY (gateway_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gateway_reading_keys (
  meter_model VARCHAR(191) NOT NULL,
  meter_id VARCHAR(191) NOT NULL,
  reading_time_raw VARCHAR(64) NOT NULL,
  PRIMARY KEY (meter_model, meter_id, reading_time_raw)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gateway_packet_signatures (
  crc VARCHAR(16) NOT NULL,
  mac VARCHAR(64) NOT NULL,
  gateway_id VARCHAR(191) NULL,
  seen_at DATETIME NOT NULL,
  PRIMARY KEY (crc, mac),
  KEY idx_gateway_packet_signatures_seen (seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gateway_packets (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  received_at VARCHAR(40) NOT NULL,
  disposition VARCHAR(32) NOT NULL,
  protocol_version VARCHAR(20) NOT NULL,
  internet CHAR(1) NOT NULL,
  packet_number VARCHAR(64) NOT NULL,
  gateway_id VARCHAR(64) NOT NULL,
  gateway_temperature VARCHAR(64) NULL,
  gateway_humidity VARCHAR(64) NULL,
  meter_type CHAR(1) NOT NULL,
  meter_model VARCHAR(191) NOT NULL,
  meter_id VARCHAR(191) NOT NULL,
  reading_time_raw VARCHAR(64) NOT NULL,
  is_replay TINYINT(1) NOT NULL,
  error_code INT NOT NULL,
  values_json JSON NOT NULL,
  date_time_alarm VARCHAR(64) NULL,
  id_alarm INT NULL,
  value_alarm DECIMAL(20,6) NULL,
  checksum VARCHAR(64) NOT NULL,
  raw_text MEDIUMTEXT NOT NULL,
  PRIMARY KEY (id),
  KEY idx_gateway_packets_received (received_at),
  KEY idx_gateway_packets_gateway (gateway_id, received_at),
  KEY idx_gateway_packets_identity (meter_model, meter_id, reading_time_raw)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gateway_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  received_at VARCHAR(40) NOT NULL,
  level VARCHAR(20) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  gateway_id VARCHAR(64) NULL,
  meter_model VARCHAR(191) NULL,
  meter_id VARCHAR(191) NULL,
  reading_time_raw VARCHAR(64) NULL,
  packet_number VARCHAR(64) NULL,
  raw_text MEDIUMTEXT NULL,
  PRIMARY KEY (id),
  KEY idx_gateway_logs_received (received_at),
  KEY idx_gateway_logs_gateway (gateway_id, received_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gateway_alarms (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  source VARCHAR(20) NOT NULL,
  gateway_id VARCHAR(64) NOT NULL,
  meter_model VARCHAR(191) NULL,
  meter_id VARCHAR(191) NULL,
  occurred_at VARCHAR(64) NULL,
  alarm_code INT NULL,
  alarm_name VARCHAR(120) NULL,
  alarm_value DECIMAL(20,6) NULL,
  parameter_name VARCHAR(120) NULL,
  parameter_value DECIMAL(20,6) NULL,
  min_value DECIMAL(20,6) NULL,
  max_value DECIMAL(20,6) NULL,
  packet_id BIGINT UNSIGNED NULL,
  created_at VARCHAR(40) NOT NULL,
  alarm_type INT NULL,
  alarm_key VARCHAR(191) NULL,
  last_at VARCHAR(64) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_gateway_alarm_key (alarm_key),
  KEY idx_gateway_alarms_created (created_at),
  KEY idx_gateway_alarms_gateway (gateway_id, created_at),
  KEY idx_gateway_alarms_source (source, created_at),
  KEY idx_gateway_alarms_meter (meter_id, parameter_name, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gateway_thresholds (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  gateway_id VARCHAR(64) NOT NULL DEFAULT '',
  meter_model VARCHAR(191) NOT NULL DEFAULT '',
  meter_id VARCHAR(191) NOT NULL DEFAULT '',
  parameter_name VARCHAR(120) NOT NULL,
  min_value DECIMAL(20,6) NULL,
  max_value DECIMAL(20,6) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_gateway_threshold (gateway_id, meter_model, meter_id, parameter_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version) VALUES ('2026-09-23-gateway-server-1');

-- Khi chạy, server tự chuyển gateway_samples / gateway_packets sang bảng nén, chia theo ngày (lib/server-gateway-storage.ts).
CREATE TABLE IF NOT EXISTS gateway_samples (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  gateway_id INT UNSIGNED NOT NULL,
  meter_type TINYINT UNSIGNED NOT NULL,
  meter_model SMALLINT UNSIGNED NOT NULL,
  meter_id BIGINT UNSIGNED NOT NULL,
  packet_number INT UNSIGNED NOT NULL,
  received_at DATETIME(3) NOT NULL,
  sampled_unix INT UNSIGNED NULL,
  is_replay TINYINT(1) NOT NULL,
  error_code SMALLINT NOT NULL,
  crc_ok TINYINT(1) NOT NULL,
  values_json JSON NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_gateway_sample_time (gateway_id, meter_id, received_at, packet_number),
  KEY idx_gateway_sample_meter (meter_model, meter_id, received_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gateway_meter_latest (
  meter_model SMALLINT UNSIGNED NOT NULL,
  meter_id BIGINT UNSIGNED NOT NULL,
  gateway_id INT UNSIGNED NOT NULL,
  meter_type TINYINT UNSIGNED NOT NULL,
  packet_number INT UNSIGNED NOT NULL,
  received_at DATETIME(3) NOT NULL,
  sampled_unix INT UNSIGNED NULL,
  error_code SMALLINT NOT NULL,
  values_json JSON NOT NULL,
  PRIMARY KEY (meter_model, meter_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version) VALUES ('2026-10-04-gateway-samples');

-- Thông báo trang quản trị (chuông) và yêu cầu xoá dự án cần Admin khác duyệt.
-- Thời gian lưu theo UTC. Ứng dụng cũng tự tạo các bảng này khi chạy (ensureProjectEventsSchema).
CREATE TABLE IF NOT EXISTS data_purge_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  project_id VARCHAR(64) NOT NULL,
  project_name VARCHAR(255) NOT NULL,
  from_day CHAR(10) NOT NULL,
  to_day CHAR(10) NOT NULL,
  include_alerts TINYINT(1) NOT NULL DEFAULT 0,
  reason VARCHAR(500) NOT NULL,
  estimate_samples BIGINT NOT NULL DEFAULT 0,
  estimate_alerts BIGINT NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  requested_by VARCHAR(64) NOT NULL,
  requested_by_name VARCHAR(100) NOT NULL,
  decided_by VARCHAR(64) NULL,
  decided_by_name VARCHAR(100) NULL,
  created_at DATETIME(3) NOT NULL,
  decided_at DATETIME(3) NULL,
  finished_at DATETIME(3) NULL,
  plan_json LONGTEXT NULL,
  step INT NOT NULL DEFAULT 0,
  deleted_rows BIGINT NOT NULL DEFAULT 0,
  error VARCHAR(500) NULL,
  PRIMARY KEY (id),
  KEY idx_data_purge_status (status),
  KEY idx_data_purge_project (project_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_deletion_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  project_id VARCHAR(64) NOT NULL,
  project_name VARCHAR(255) NOT NULL,
  requested_by VARCHAR(64) NOT NULL,
  requested_by_name VARCHAR(100) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  decided_by VARCHAR(64) NULL,
  decided_by_name VARCHAR(100) NULL,
  created_at DATETIME(3) NOT NULL,
  decided_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_project_deletion_project (project_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_notifications (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  type VARCHAR(40) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  project_name VARCHAR(255) NOT NULL,
  actor_id VARCHAR(64) NULL,
  actor_name VARCHAR(100) NULL,
  request_id BIGINT UNSIGNED NULL,
  detail VARCHAR(255) NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_admin_notifications_created (created_at),
  KEY idx_admin_notifications_project (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Lịch sử gắn / thay đồng hồ của điểm đo (UTC). Biên bản thay đồng hồ: final_index = chỉ số chốt đồng hồ cũ,
-- initial_index = chỉ số ban đầu đồng hồ mới (kWh). Điện năng được nối liên tục qua các lần thay (lib/meter-continuity.ts).
CREATE TABLE IF NOT EXISTS meter_point_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  project_id VARCHAR(64) NOT NULL,
  meter_point_id VARCHAR(100) NOT NULL,
  category VARCHAR(100) NULL,
  serial_number VARCHAR(100) NOT NULL,
  valid_from DATETIME NOT NULL DEFAULT '2020-01-01 00:00:00',
  valid_to DATETIME NULL,
  final_index DECIMAL(18,6) NULL,
  initial_index DECIMAL(18,6) NULL,
  replaced_by VARCHAR(100) NULL,
  recorded_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_mph_point (project_id, meter_point_id, valid_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Các lần hệ thống nghi thay đồng hồ (chỉ số tụt, không hồi lại) chờ quản trị viên nhập biên bản / bỏ qua.
CREATE TABLE IF NOT EXISTS meter_reset_suspects (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  project_id VARCHAR(64) NOT NULL,
  meter_point_id VARCHAR(100) NOT NULL,
  serial_number VARCHAR(100) NOT NULL,
  detected_at DATETIME NOT NULL,
  before_index DECIMAL(18,6) NOT NULL,
  after_index DECIMAL(18,6) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mrs_point (project_id, meter_point_id, detected_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_notification_seen (
  account_id VARCHAR(64) NOT NULL,
  seen_at DATETIME(3) NOT NULL,
  PRIMARY KEY (account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Thư viện cảnh báo dùng chung theo loại điểm đo (Cấu hình → Thư viện cảnh báo).
-- Một dòng id = 'default', payload = { categoriesByUtility, alarmsByCategory } (cùng cấu trúc alertConfig của dự án).
-- Ứng dụng cũng tự tạo bảng này khi chạy (ensureAlertLibrarySchema).
CREATE TABLE IF NOT EXISTS alert_library (
  id VARCHAR(32) NOT NULL,
  payload JSON NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Thư viện mẫu báo cáo dùng chung theo loại điểm đo (Cấu hình → Thư viện báo cáo).
-- payload = { headerFooter, enabledReports, fieldsByReport, titles, layout }.
-- Ứng dụng tự tạo bảng này khi chạy và thêm sẵn 4 mẫu cho loại Điện nếu bảng trống (ensureReportTemplatesSchema).
CREATE TABLE IF NOT EXISTS report_templates (
  id VARCHAR(64) NOT NULL,
  meter_type VARCHAR(100) NOT NULL,
  name VARCHAR(200) NOT NULL,
  payload JSON NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_report_templates_type (meter_type, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tệp mẫu tải lên Thư viện báo cáo (name = 'ghg-word': mẫu Word báo cáo kiểm kê khí nhà kính).
-- Ứng dụng tự tạo bảng này khi chạy (lib/server-ghg-report.ts).
CREATE TABLE IF NOT EXISTS report_files (
  name VARCHAR(40) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  size INT UNSIGNED NOT NULL,
  uploaded_at DATETIME NOT NULL,
  uploaded_by VARCHAR(150) NOT NULL DEFAULT '',
  data MEDIUMBLOB NOT NULL,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Vai trò tài khoản quản trị (trừ Admin: luôn toàn quyền) và ma trận quyền (Cấu hình → Cấu hình phân quyền).
CREATE TABLE IF NOT EXISTS roles (
  id VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(255) NULL,
  permissions_json LONGTEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO roles (id, name, description, permissions_json)
VALUES ('Manage', 'Manage', 'Quản trị theo dự án được giao', '["projects.view","projects.create","projects.update","projects.delete","devices.view","devices.create","devices.update","devices.delete","gateway.view","gateway.update","emissionFactors.view","emissionFactors.create","emissionFactors.update","emissionFactors.delete","meterTypes.view","meterTypes.create","meterTypes.update","meterTypes.delete","libraries.view","libraries.create","libraries.update","libraries.delete"]');

-- Thống kê ngày của từng thông số (lib/server-gateway-stats.ts; server tự tạo và tự tính khi chạy).
CREATE TABLE IF NOT EXISTS gateway_stats_day (
  meter_id BIGINT UNSIGNED NOT NULL,
  day CHAR(10) NOT NULL,
  stats LONGTEXT NOT NULL,
  PRIMARY KEY (meter_id, day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cấu hình website (lib/server-site.ts; server cũng tự tạo khi chạy).
CREATE TABLE IF NOT EXISTS site_settings (
  id INT NOT NULL,
  payload LONGTEXT NOT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS site_assets (
  name VARCHAR(30) NOT NULL,
  mime VARCHAR(60) NOT NULL,
  version CHAR(16) NOT NULL,
  data MEDIUMBLOB NOT NULL,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Giới hạn số lần đăng nhập sai (lib/server-login-guard.ts; server cũng tự tạo khi chạy).
CREATE TABLE IF NOT EXISTS login_attempts (
  key_hash CHAR(64) NOT NULL,
  kind VARCHAR(10) NOT NULL,
  account_key VARCHAR(80) NULL,
  label VARCHAR(160) NULL,
  ip VARCHAR(64) NULL,
  fails INT NOT NULL DEFAULT 0,
  level INT NOT NULL DEFAULT 0,
  window_at BIGINT NOT NULL DEFAULT 0,
  blocked_until BIGINT NOT NULL DEFAULT 0,
  last_at BIGINT NOT NULL DEFAULT 0,
  notified_at BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (key_hash),
  KEY idx_login_attempts_last (last_at),
  KEY idx_login_attempts_account (account_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS login_devices (
  token_hash CHAR(64) NOT NULL,
  account_key VARCHAR(80) NOT NULL,
  last_at BIGINT NOT NULL,
  PRIMARY KEY (token_hash, account_key),
  KEY idx_login_devices_last (last_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS login_guard_settings (
  id INT NOT NULL,
  payload LONGTEXT NOT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cấu hình chung của gateway (khoá + chế độ kiểm MAC). Web cũng tự tạo khi chạy (lib/gateway-mac.ts).
-- Khoá MAC chỉ nhập trên trang Gateway, không ghi vào file này.
CREATE TABLE IF NOT EXISTS gateway_settings (
  name VARCHAR(64) NOT NULL,
  value TEXT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Vùng bản tin lỗi (sai CRC / MAC, sai định dạng, trùng, đồng hồ chưa khai báo...), tách khỏi gateway_packets.
-- Giới hạn theo dung lượng (gateway_settings.reject_max_mb, mặc định 512 MB): đầy thì xoá bản cũ nhất.
-- Web cũng tự tạo khi chạy (lib/gateway-rejects.ts).
CREATE TABLE IF NOT EXISTS gateway_rejects (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  received_at DATETIME(3) NOT NULL,
  disposition VARCHAR(32) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  gateway_id VARCHAR(64) NULL,
  meter_model VARCHAR(191) NULL,
  meter_id VARCHAR(191) NULL,
  packet_number VARCHAR(64) NULL,
  source_ip VARCHAR(64) NULL,
  raw_length INT UNSIGNED NOT NULL,
  raw_text TEXT NOT NULL,
  row_bytes INT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  KEY idx_gateway_rejects_received (received_at),
  KEY idx_gateway_rejects_size (disposition, row_bytes)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Trang Cấu hình website → Tài nguyên máy chủ: dung lượng ổ đĩa / database mỗi ngày để tính tốc độ tăng.
CREATE TABLE IF NOT EXISTS server_resource_daily (
  day DATE NOT NULL,
  disk_total BIGINT UNSIGNED NOT NULL,
  disk_used BIGINT UNSIGNED NOT NULL,
  db_bytes BIGINT UNSIGNED NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
