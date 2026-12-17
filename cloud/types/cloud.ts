export type CloudMemberRole = 'owner' | 'company_admin' | 'branch_manager' | 'analyst';

export interface CloudUser {
  id: number;
  uuid: string;
  name: string;
  email: string;
  status: 'active' | 'disabled';
  created_at: string;
  updated_at: string;
}

export interface CloudCompany {
  id: number;
  uuid: string;
  owner_user_id: number;
  name: string;
  legal_name: string | null;
  code: string;
  country_code: string;
  currency_code: string;
  timezone: string;
  status: 'active' | 'suspended';
  created_at: string;
  updated_at: string;
}

export interface CloudCompanyMember {
  id: number;
  uuid: string;
  company_id: number;
  user_id: number;
  role: CloudMemberRole;
  branch_ids: number[];
  created_at: string;
}

export interface CloudRestaurant {
  id: number;
  uuid: string;
  company_id: number;
  name: string;
  legal_name: string | null;
  address_line_1: string;
  city: string;
  country_code: string;
  phone: string;
  email: string | null;
  currency_code: string;
  currency_symbol: string;
  timezone: string;
  default_tax_rate: number;
  tax_inclusive: boolean;
  service_charge_rate: number;
  settings: Record<string, unknown>;
  catalog_version: number;
  updated_at: string;
}

export interface CloudBranch {
  id: number;
  uuid: string;
  company_id: number;
  restaurant_id: number;
  name: string;
  code: string;
  address: string | null;
  phone: string | null;
  timezone: string | null;
  is_active: boolean;
  registration_status: 'unpaired' | 'connected' | 'revoked';
  installation_uuid: string | null;
  last_seen_at: string | null;
  last_sync_at: string | null;
  last_sync_status: string | null;
  pending_outbox_count: number;
  failed_outbox_count: number;
  app_version: string | null;
  config_version: number;
  created_at: string;
  updated_at: string;
}

export interface CloudSyncEventEnvelope {
  event_id: string;
  company_id: string;
  restaurant_id: string;
  branch_id: string;
  entity_type: string;
  entity_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  created_at: string;
  schema_version: number;
  idempotency_key: string;
}

export interface CloudCommandEnvelope {
  id: number;
  command_id: string;
  company_uuid: string;
  restaurant_uuid: string;
  branch_uuid: string | null;
  target_scope: 'restaurant' | 'branch';
  command_type:
    | 'menu.upsert'
    | 'product.upsert'
    | 'product.availability'
    | 'branch.settings'
    | 'restaurant.config'
    | 'staff.permissions';
  entity_type: string;
  entity_uuid: string;
  version: number;
  payload: Record<string, unknown>;
  status: 'pending' | 'delivered' | 'acknowledged' | 'failed';
  created_at: string;
}
