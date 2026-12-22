CREATE TABLE IF NOT EXISTS technician_reschedule_requests (
    id CHAR(36) NOT NULL,
    request_id CHAR(36) NOT NULL,
    technician_id CHAR(36) NOT NULL,
    requested_date DATE NOT NULL,
    requested_time TIME NULL,
    reason VARCHAR(1000) NOT NULL,
    review_status VARCHAR(20) NOT NULL DEFAULT 'pending',
    review_remarks TEXT NULL,
    reviewed_by CHAR(36) NULL,
    reviewed_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_technician_reschedule_request_status (request_id, review_status),
    KEY idx_technician_reschedule_status_created (review_status, created_at),
    KEY idx_technician_reschedule_technician_created (technician_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
