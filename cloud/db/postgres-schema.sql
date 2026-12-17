-- Reference PostgreSQL Schema for Multi-Instance Cloud Deployment (VPS / Cloud SQL / Managed PostgreSQL)
-- Mirrors cloud/db/migrations.ts with BIGSERIAL & TIMESTAMPTZ types for horizontal scaling behind stateless HTTPS nodes.

CREATE TABLE IF NOT EXISTS cloud_users (
  id BIGSERIAL PRIMARY KEY,
  uuid UUID NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cloud_companies (
  id BIGSERIAL PRIMARY KEY,
  uuid UUID NOT NULL UNIQUE,
  owner_user_id BIGINT NOT NULL REFERENCES cloud_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  legal_name TEXT,
  code TEXT NOT NULL,
  country_code CHAR(2) NOT NULL DEFAULT 'US',
  currency_code CHAR(3) NOT NULL DEFAULT 'USD',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cloud_company_members (
  id BIGSERIAL PRIMARY KEY,
  uuid UUID NOT NULL UNIQUE,
  company_id BIGINT NOT NULL REFERENCES cloud_companies(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES cloud_users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  branch_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(company_id, user_id)
);

CREATE TABLE IF NOT EXISTS cloud_restaurants (
  id BIGSERIAL PRIMARY KEY,
  uuid UUID NOT NULL UNIQUE,
  company_id BIGINT NOT NULL REFERENCES cloud_companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  legal_name TEXT,
  address_line_1 TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  country_code CHAR(2) NOT NULL DEFAULT 'US',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT,
  currency_code CHAR(3) NOT NULL DEFAULT 'USD',
  currency_symbol TEXT NOT NULL DEFAULT '$',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  default_tax_rate NUMERIC(6,3) NOT NULL DEFAULT 0,
  tax_inclusive BOOLEAN NOT NULL DEFAULT FALSE,
  service_charge_rate NUMERIC(6,3) NOT NULL DEFAULT 0,
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  catalog_version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cloud_branches (
  id BIGSERIAL PRIMARY KEY,
  uuid UUID NOT NULL UNIQUE,
  company_id BIGINT NOT NULL REFERENCES cloud_companies(id) ON DELETE CASCADE,
  restaurant_id BIGINT NOT NULL REFERENCES cloud_restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  timezone TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  registration_status TEXT NOT NULL DEFAULT 'unpaired',
  installation_uuid UUID,
  last_seen_at TIMESTAMPTZ,
  last_sync_at TIMESTAMPTZ,
  last_sync_status TEXT,
  pending_outbox_count INTEGER NOT NULL DEFAULT 0,
  failed_outbox_count INTEGER NOT NULL DEFAULT 0,
  app_version TEXT,
  config_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cloud_ingested_events (
  id BIGSERIAL PRIMARY KEY,
  event_id UUID NOT NULL UNIQUE,
  company_id BIGINT NOT NULL REFERENCES cloud_companies(id) ON DELETE CASCADE,
  restaurant_id BIGINT NOT NULL REFERENCES cloud_restaurants(id) ON DELETE CASCADE,
  branch_id BIGINT NOT NULL REFERENCES cloud_branches(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  idempotency_key TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  source_created_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processing_status TEXT NOT NULL DEFAULT 'processed',
  error_message TEXT,
  UNIQUE(branch_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS cloud_branch_commands (
  id BIGSERIAL PRIMARY KEY,
  command_id UUID NOT NULL UNIQUE,
  company_id BIGINT NOT NULL REFERENCES cloud_companies(id) ON DELETE CASCADE,
  restaurant_id BIGINT NOT NULL REFERENCES cloud_restaurants(id) ON DELETE CASCADE,
  branch_id BIGINT NOT NULL REFERENCES cloud_branches(id) ON DELETE CASCADE,
  target_scope TEXT NOT NULL,
  command_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_uuid TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  payload_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  ack_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivered_at TIMESTAMPTZ,
  acknowledged_at TIMESTAMPTZ
);
