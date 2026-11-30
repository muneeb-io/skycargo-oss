-- ============================================================
-- ACMS — Air Cargo Management System (backend-only)
-- Migration 001: initial schema (PostgreSQL 13+)
-- Generated from SQLAlchemy models — do not edit by hand;
-- regenerate with scripts/dump_pg_schema.py
--
-- Apply:  psql "postgresql://user:pass@host:5432/acms" -f migrations/001_initial.sql
-- ============================================================

BEGIN;
CREATE TABLE users (
	id SERIAL NOT NULL, 
	username VARCHAR(64) NOT NULL, 
	password_hash VARCHAR(256) NOT NULL, 
	role VARCHAR(16) NOT NULL, 
	station VARCHAR(3) NOT NULL, 
	active BOOLEAN NOT NULL, 
	failed_logins INTEGER NOT NULL, 
	locked_until TIMESTAMP WITH TIME ZONE, 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id)
);

CREATE UNIQUE INDEX ix_users_username ON users (username);

CREATE TABLE awb_stock_ranges (
	id SERIAL NOT NULL, 
	prefix VARCHAR(3) NOT NULL, 
	start_serial INTEGER NOT NULL, 
	end_serial INTEGER NOT NULL, 
	next_serial INTEGER NOT NULL, 
	station VARCHAR(3) NOT NULL, 
	agent_name VARCHAR(120), 
	status VARCHAR(16) NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_stock_range UNIQUE (prefix, start_serial, end_serial)
);

CREATE INDEX ix_awb_stock_ranges_station ON awb_stock_ranges (station);

CREATE INDEX ix_awb_stock_ranges_prefix ON awb_stock_ranges (prefix);

CREATE TABLE awbs (
	id SERIAL NOT NULL, 
	awb_no VARCHAR(16) NOT NULL, 
	prefix VARCHAR(3) NOT NULL, 
	serial INTEGER NOT NULL, 
	check_digit INTEGER NOT NULL, 
	origin VARCHAR(3) NOT NULL, 
	destination VARCHAR(3) NOT NULL, 
	carrier_code VARCHAR(2) NOT NULL, 
	shipper_name VARCHAR(120) NOT NULL, 
	shipper_address TEXT NOT NULL, 
	shipper_account VARCHAR(64), 
	consignee_name VARCHAR(120) NOT NULL, 
	consignee_address TEXT NOT NULL, 
	consignee_country VARCHAR(2), 
	consignee_phone VARCHAR(32), 
	consignee_account VARCHAR(64), 
	agent_name VARCHAR(120), 
	agent_city VARCHAR(64), 
	agent_iata_code VARCHAR(16), 
	agent_account VARCHAR(64), 
	requested_routing VARCHAR(120), 
	accounting_information TEXT, 
	currency VARCHAR(3) NOT NULL, 
	charges_code VARCHAR(16), 
	wt_val VARCHAR(2) NOT NULL, 
	other_charges_pp VARCHAR(64), 
	other_charges_cc VARCHAR(64), 
	declared_value_carriage VARCHAR(32), 
	declared_value_customs VARCHAR(32), 
	handling_information TEXT, 
	execution_date VARCHAR(10), 
	station VARCHAR(3) NOT NULL, 
	issued_by VARCHAR(64) NOT NULL, 
	issued_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	status VARCHAR(16) NOT NULL, 
	gross_weight FLOAT NOT NULL, 
	volume_cm3 FLOAT NOT NULL, 
	chargeable_weight FLOAT NOT NULL, 
	total_amount FLOAT NOT NULL, 
	version INTEGER NOT NULL, 
	PRIMARY KEY (id)
);

CREATE INDEX ix_awbs_station ON awbs (station);

CREATE INDEX ix_awbs_destination ON awbs (destination);

CREATE INDEX ix_awbs_status ON awbs (status);

CREATE UNIQUE INDEX ix_awbs_awb_no ON awbs (awb_no);

CREATE TABLE flights (
	id SERIAL NOT NULL, 
	flight_no VARCHAR(10) NOT NULL, 
	carrier_code VARCHAR(2) NOT NULL, 
	origin VARCHAR(3) NOT NULL, 
	destination VARCHAR(3) NOT NULL, 
	std TIMESTAMP WITH TIME ZONE NOT NULL, 
	sta TIMESTAMP WITH TIME ZONE NOT NULL, 
	aircraft_type VARCHAR(8), 
	rotation VARCHAR(2), 
	source VARCHAR(8) NOT NULL, 
	capacity_kg FLOAT NOT NULL, 
	capacity_vol FLOAT NOT NULL, 
	status VARCHAR(16) NOT NULL, 
	PRIMARY KEY (id)
);

CREATE INDEX ix_flights_origin ON flights (origin);

CREATE INDEX ix_flights_flight_no ON flights (flight_no);

CREATE INDEX ix_flights_destination ON flights (destination);

CREATE TABLE edit_locks (
	id SERIAL NOT NULL, 
	resource_type VARCHAR(16) NOT NULL, 
	resource_id VARCHAR(32) NOT NULL, 
	holder VARCHAR(64) NOT NULL, 
	station VARCHAR(3), 
	lock_token VARCHAR(64) NOT NULL, 
	acquired_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_edit_lock UNIQUE (resource_type, resource_id), 
	UNIQUE (lock_token)
);

CREATE TABLE audit_logs (
	id SERIAL NOT NULL, 
	ts TIMESTAMP WITH TIME ZONE NOT NULL, 
	actor VARCHAR(64) NOT NULL, 
	role VARCHAR(16) NOT NULL, 
	action VARCHAR(48) NOT NULL, 
	entity_type VARCHAR(24) NOT NULL, 
	entity_id VARCHAR(64) NOT NULL, 
	before_json TEXT, 
	after_json TEXT, 
	ip VARCHAR(64), 
	prev_hash VARCHAR(64) NOT NULL, 
	hash VARCHAR(64) NOT NULL, 
	PRIMARY KEY (id)
);

CREATE INDEX ix_audit_logs_actor ON audit_logs (actor);

CREATE INDEX ix_audit_logs_entity_id ON audit_logs (entity_id);

CREATE INDEX ix_audit_logs_action ON audit_logs (action);

CREATE TABLE cass_agents (
	id SERIAL NOT NULL, 
	name VARCHAR(120) NOT NULL, 
	cass_code VARCHAR(8) NOT NULL, 
	iata_code VARCHAR(16), 
	station VARCHAR(3) NOT NULL, 
	PRIMARY KEY (id)
);

CREATE INDEX ix_cass_agents_station ON cass_agents (station);

CREATE TABLE ich_statements (
	id SERIAL NOT NULL, 
	period VARCHAR(7) NOT NULL, 
	currency VARCHAR(3) NOT NULL, 
	lines JSON, 
	net_total FLOAT NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id)
);

CREATE INDEX ix_ich_statements_period ON ich_statements (period);

CREATE TABLE invoices (
	id SERIAL NOT NULL, 
	kind VARCHAR(8) NOT NULL, 
	customer VARCHAR(120) NOT NULL, 
	awb_no VARCHAR(16), 
	amount FLOAT NOT NULL, 
	currency VARCHAR(3) NOT NULL, 
	period VARCHAR(7) NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id)
);

CREATE INDEX ix_invoices_customer ON invoices (customer);

CREATE INDEX ix_invoices_period ON invoices (period);

CREATE TABLE help_contents (
	id SERIAL NOT NULL, 
	screen_key VARCHAR(32) NOT NULL, 
	title VARCHAR(120) NOT NULL, 
	body_md TEXT NOT NULL, 
	steps JSON, 
	PRIMARY KEY (id), 
	UNIQUE (screen_key)
);

CREATE TABLE idempotency_keys (
	id SERIAL NOT NULL, 
	key VARCHAR(64) NOT NULL, 
	endpoint VARCHAR(64) NOT NULL, 
	request_hash VARCHAR(64) NOT NULL, 
	response_status INTEGER NOT NULL, 
	response_json JSON, 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id)
);

CREATE UNIQUE INDEX ix_idempotency_keys_key ON idempotency_keys (key);

CREATE TABLE rating_rules (
	id SERIAL NOT NULL, 
	origin VARCHAR(3) NOT NULL, 
	destination VARCHAR(3) NOT NULL, 
	rate_type VARCHAR(2) NOT NULL, 
	breakpoint FLOAT, 
	rate FLOAT NOT NULL, 
	currency VARCHAR(3) NOT NULL, 
	carrier VARCHAR(3) NOT NULL, 
	PRIMARY KEY (id)
);

CREATE INDEX ix_rate_lane ON rating_rules (origin, destination);

CREATE TABLE partners (
	id SERIAL NOT NULL, 
	name VARCHAR(120) NOT NULL, 
	kind VARCHAR(16) NOT NULL, 
	carrier_code VARCHAR(3), 
	sita_address VARCHAR(8) NOT NULL, 
	active BOOLEAN NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id)
);

CREATE UNIQUE INDEX ix_partners_sita_address ON partners (sita_address);

CREATE TABLE sita_routing (
	id SERIAL NOT NULL, 
	message_type VARCHAR(8) NOT NULL, 
	carrier_code VARCHAR(3), 
	station VARCHAR(3), 
	destination_sita VARCHAR(8) NOT NULL, 
	transport VARCHAR(8) NOT NULL, 
	priority INTEGER NOT NULL, 
	active BOOLEAN NOT NULL, 
	PRIMARY KEY (id)
);

CREATE INDEX ix_sita_routing_message_type ON sita_routing (message_type);

CREATE TABLE sita_config (
	id SERIAL NOT NULL, 
	key VARCHAR(48) NOT NULL, 
	value TEXT NOT NULL, 
	secret BOOLEAN NOT NULL, 
	PRIMARY KEY (id)
);

CREATE UNIQUE INDEX ix_sita_config_key ON sita_config (key);

CREATE TABLE awb_issued (
	id SERIAL NOT NULL, 
	prefix VARCHAR(3) NOT NULL, 
	serial INTEGER NOT NULL, 
	awb_no VARCHAR(16) NOT NULL, 
	station VARCHAR(3) NOT NULL, 
	stock_range_id INTEGER, 
	issued_by VARCHAR(64) NOT NULL, 
	issued_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_prefix_serial UNIQUE (prefix, serial), 
	FOREIGN KEY(stock_range_id) REFERENCES awb_stock_ranges (id)
);

CREATE UNIQUE INDEX ix_awb_issued_awb_no ON awb_issued (awb_no);

CREATE TABLE awb_lines (
	id SERIAL NOT NULL, 
	awb_id INTEGER NOT NULL, 
	pieces INTEGER NOT NULL, 
	weight_code VARCHAR(1) NOT NULL, 
	gross_weight FLOAT NOT NULL, 
	description TEXT NOT NULL, 
	hs_code VARCHAR(16), 
	length_cm FLOAT, 
	width_cm FLOAT, 
	height_cm FLOAT, 
	PRIMARY KEY (id), 
	FOREIGN KEY(awb_id) REFERENCES awbs (id)
);

CREATE INDEX ix_awb_lines_awb_id ON awb_lines (awb_id);

CREATE TABLE awb_routing (
	id SERIAL NOT NULL, 
	awb_id INTEGER NOT NULL, 
	seq INTEGER NOT NULL, 
	to_airport VARCHAR(3) NOT NULL, 
	by_carrier VARCHAR(2) NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(awb_id) REFERENCES awbs (id)
);

CREATE INDEX ix_awb_routing_awb_id ON awb_routing (awb_id);

CREATE TABLE flight_bookings (
	id SERIAL NOT NULL, 
	flight_id INTEGER NOT NULL, 
	awb_id INTEGER NOT NULL, 
	pieces INTEGER NOT NULL, 
	weight FLOAT NOT NULL, 
	volume FLOAT NOT NULL, 
	status VARCHAR(8) NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(flight_id) REFERENCES flights (id), 
	UNIQUE (awb_id), 
	FOREIGN KEY(awb_id) REFERENCES awbs (id)
);

CREATE INDEX ix_flight_bookings_flight_id ON flight_bookings (flight_id);

CREATE TABLE shipments (
	id SERIAL NOT NULL, 
	awb_id INTEGER NOT NULL, 
	status VARCHAR(4) NOT NULL, 
	current_station VARCHAR(3), 
	pod_name VARCHAR(120), 
	pod_at TIMESTAMP WITH TIME ZONE, 
	last_event_at TIMESTAMP WITH TIME ZONE, 
	PRIMARY KEY (id), 
	FOREIGN KEY(awb_id) REFERENCES awbs (id)
);

CREATE UNIQUE INDEX ix_shipments_awb_id ON shipments (awb_id);

CREATE INDEX ix_shipments_status ON shipments (status);

CREATE TABLE ulds (
	id SERIAL NOT NULL, 
	tag VARCHAR(16) NOT NULL, 
	uld_type VARCHAR(4) NOT NULL, 
	owner_carrier VARCHAR(2) NOT NULL, 
	tare_weight FLOAT NOT NULL, 
	station VARCHAR(3) NOT NULL, 
	flight_id INTEGER, 
	PRIMARY KEY (id), 
	UNIQUE (tag), 
	FOREIGN KEY(flight_id) REFERENCES flights (id)
);

CREATE TABLE notoc_entries (
	id SERIAL NOT NULL, 
	flight_id INTEGER NOT NULL, 
	uld_tag VARCHAR(16) NOT NULL, 
	un_no VARCHAR(8) NOT NULL, 
	proper_shipping_name VARCHAR(160) NOT NULL, 
	hazard_class VARCHAR(8) NOT NULL, 
	packaging_group VARCHAR(4), 
	quantity INTEGER NOT NULL, 
	packing_instruction VARCHAR(16), 
	attn VARCHAR(120), 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(flight_id) REFERENCES flights (id)
);

CREATE INDEX ix_notoc_entries_flight_id ON notoc_entries (flight_id);

CREATE TABLE security_filings (
	id SERIAL NOT NULL, 
	awb_id INTEGER NOT NULL, 
	regime VARCHAR(16) NOT NULL, 
	status VARCHAR(16) NOT NULL, 
	mrn VARCHAR(32), 
	ucr VARCHAR(32), 
	control_no VARCHAR(32), 
	elements JSON, 
	response JSON, 
	submitted_at TIMESTAMP WITH TIME ZONE, 
	cleared_at TIMESTAMP WITH TIME ZONE, 
	PRIMARY KEY (id), 
	FOREIGN KEY(awb_id) REFERENCES awbs (id)
);

CREATE INDEX ix_security_filings_awb_id ON security_filings (awb_id);

CREATE INDEX ix_security_filings_regime ON security_filings (regime);

CREATE TABLE cass_invoices (
	id SERIAL NOT NULL, 
	agent_id INTEGER NOT NULL, 
	period VARCHAR(7) NOT NULL, 
	awb_count INTEGER NOT NULL, 
	weight_total FLOAT NOT NULL, 
	amount_total FLOAT NOT NULL, 
	currency VARCHAR(3) NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(agent_id) REFERENCES cass_agents (id)
);

CREATE INDEX ix_cass_invoices_period ON cass_invoices (period);

CREATE INDEX ix_cass_invoices_agent_id ON cass_invoices (agent_id);

CREATE TABLE one_record_objects (
	id SERIAL NOT NULL, 
	awb_id INTEGER, 
	otype VARCHAR(32) NOT NULL, 
	jsonld JSON, 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(awb_id) REFERENCES awbs (id)
);

CREATE INDEX ix_one_record_objects_awb_id ON one_record_objects (awb_id);

CREATE TABLE message_log (
	id SERIAL NOT NULL, 
	direction VARCHAR(4) NOT NULL, 
	message_type VARCHAR(8) NOT NULL, 
	version INTEGER NOT NULL, 
	standard VARCHAR(4) NOT NULL, 
	stage VARCHAR(16), 
	status_code VARCHAR(3), 
	awb_id INTEGER, 
	flight_id INTEGER, 
	origin_sita VARCHAR(8), 
	destination_sita VARCHAR(8), 
	transport VARCHAR(8) NOT NULL, 
	mode VARCHAR(4) NOT NULL, 
	raw_text TEXT NOT NULL, 
	content_hash VARCHAR(64) NOT NULL, 
	validation JSON, 
	state VARCHAR(12) NOT NULL, 
	reject_reason VARCHAR(200), 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_msg_content UNIQUE (direction, content_hash), 
	FOREIGN KEY(awb_id) REFERENCES awbs (id), 
	FOREIGN KEY(flight_id) REFERENCES flights (id)
);

CREATE INDEX ix_message_log_content_hash ON message_log (content_hash);

CREATE UNIQUE INDEX ix_msg_awb_once ON message_log (awb_id, message_type, coalesce(status_code, ''), direction);

CREATE INDEX ix_message_log_awb_id ON message_log (awb_id);

CREATE INDEX ix_message_log_message_type ON message_log (message_type);

CREATE INDEX ix_message_log_flight_id ON message_log (flight_id);

CREATE TABLE shipment_events (
	id SERIAL NOT NULL, 
	shipment_id INTEGER NOT NULL, 
	status VARCHAR(4) NOT NULL, 
	station VARCHAR(3) NOT NULL, 
	actor VARCHAR(64) NOT NULL, 
	fsu_message TEXT, 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(shipment_id) REFERENCES shipments (id)
);

CREATE INDEX ix_shipment_events_shipment_id ON shipment_events (shipment_id);

CREATE TABLE outbox_messages (
	id SERIAL NOT NULL, 
	message_log_id INTEGER NOT NULL, 
	idempotency_key VARCHAR(48) NOT NULL, 
	status VARCHAR(12) NOT NULL, 
	attempts INTEGER NOT NULL, 
	next_attempt_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	last_error VARCHAR(200), 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	sent_at TIMESTAMP WITH TIME ZONE, 
	PRIMARY KEY (id), 
	FOREIGN KEY(message_log_id) REFERENCES message_log (id)
);

CREATE INDEX ix_outbox_messages_message_log_id ON outbox_messages (message_log_id);

CREATE INDEX ix_outbox_messages_status ON outbox_messages (status);

CREATE UNIQUE INDEX ix_outbox_messages_idempotency_key ON outbox_messages (idempotency_key);

-- ------------------------------------------------------------
-- Append-only enforcement: audit trail + EDI message log.
-- UPDATE/DELETE are blocked at the engine level so even direct
-- DB access cannot rewrite history (forensics guarantee).
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION audit_logs_block_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_logs_no_update ON audit_logs;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION audit_logs_block_mutation();


CREATE OR REPLACE FUNCTION message_log_block_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'message_log is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS message_log_no_update ON message_log;
CREATE TRIGGER message_log_no_update BEFORE UPDATE OR DELETE ON message_log
    FOR EACH ROW EXECUTE FUNCTION message_log_block_mutation();


COMMIT;
