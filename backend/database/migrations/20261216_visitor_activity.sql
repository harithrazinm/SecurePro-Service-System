CREATE TABLE IF NOT EXISTS visitor_activity (
    visit_day DATE NOT NULL,
    browser_id CHAR(36) CHARACTER SET ascii NOT NULL,
    views INT UNSIGNED NOT NULL DEFAULT 1,
    PRIMARY KEY (visit_day, browser_id)
) ENGINE=InnoDB;
