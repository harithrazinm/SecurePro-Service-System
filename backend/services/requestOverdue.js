// All request-list APIs use the same status-entry timestamp for overdue checks.
const overdueSinceSql = `DATE_FORMAT(CASE sr.status
    WHEN 'pending' THEN COALESCE((SELECT MAX(h.changed_at) FROM request_status_history h WHERE BINARY h.request_id = BINARY sr.id AND h.new_status = 'pending'), sr.created_at)
    WHEN 'assigned' THEN COALESCE(sr.assigned_at, (SELECT MAX(h.changed_at) FROM request_status_history h WHERE BINARY h.request_id = BINARY sr.id AND h.new_status = 'assigned'), sr.updated_at)
    WHEN 'in_progress' THEN COALESCE(sr.technician_started_at, (SELECT MAX(h.changed_at) FROM request_status_history h WHERE BINARY h.request_id = BINARY sr.id AND h.new_status = 'in_progress'), sr.updated_at)
    WHEN 'awaiting_payment' THEN COALESCE((SELECT MAX(h.changed_at) FROM request_status_history h WHERE BINARY h.request_id = BINARY sr.id AND h.new_status = 'awaiting_payment'), sr.updated_at)
    ELSE NULL END, '%Y-%m-%d %H:%i:%s') AS overdue_since`;
module.exports = { overdueSinceSql };
