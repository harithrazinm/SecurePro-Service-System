-- Additive session table. Existing visitor_activity rows are not modified.
CREATE TABLE IF NOT EXISTS visitor_sessions (
    session_id CHAR(36) CHARACTER SET ascii NOT NULL,
    browser_id CHAR(36) CHARACTER SET ascii NOT NULL,
    current_page VARCHAR(500) NOT NULL,
    device_category VARCHAR(20) NOT NULL DEFAULT 'desktop',
    browser_name VARCHAR(40) NOT NULL DEFAULT 'Other',
    os_name VARCHAR(40) NOT NULL DEFAULT 'Other',
    traffic_source VARCHAR(120) NOT NULL DEFAULT 'Direct',
    first_seen_at DATETIME NOT NULL,
    last_seen_at DATETIME NOT NULL,
    PRIMARY KEY (session_id),
    KEY idx_visitor_sessions_recent (last_seen_at),
    KEY idx_visitor_sessions_period (first_seen_at, browser_id),
    KEY idx_visitor_sessions_source (traffic_source, first_seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
