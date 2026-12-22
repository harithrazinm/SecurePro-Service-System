ALTER TABLE service_requests
    ADD COLUMN estimated_duration_value SMALLINT UNSIGNED NULL AFTER scheduled_time,
    ADD COLUMN estimated_duration_unit VARCHAR(10) NULL AFTER estimated_duration_value,
    ADD COLUMN estimated_completion_date DATE NULL AFTER estimated_duration_unit;
