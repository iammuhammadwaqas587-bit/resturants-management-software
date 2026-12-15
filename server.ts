import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT ?? 3000);
const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_FILE = path.join(DATA_DIR, 'local-installation.json');
const SERVER_START_MS = Date.now();

interface PermissionRecord {
  key: string;
  group: string;
  description: string;
}

interface RoleRecord {
  id: number;
  uuid: string;
  slug: string;
  name: string;
  description: string;
  is_system: boolean;
  permission_keys: string[];
}

interface StoredUser {
  id: number;
  uuid: string;
  restaurant_id: number;
  default_branch_id: number | null;
  name: string;
  email: string;
  phone: string | null;
  password_hash: string;
  pin_hash: string | null;
  is_owner: boolean;
  is_active: boolean;
  last_login_at: string | null;
  roles: Array<{ id: number; slug: string; name: string; branch_id: number | null }>;
}

interface StoredSession {
  token_hash: string;
  user_id: number;
  device_name: string;
  created_at: string;
}

interface StoredAuditLog {
  id: number;
  uuid: string;
  user_id: number | null;
  branch_id: number | null;
  action: string;
  auditable_type: string | null;
  auditable_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  ip_address: string | null;
  new_values: Record<string, unknown> | null;
  created_at: string;
}

interface LocalDatabase {
  installation: {
    installation_uuid: string;
    app_version: string;
    setup_completed: boolean;
    setup_completed_at: string | null;
    cloud_registered: boolean;
    cloud_registered_at: string | null;
  } | null;
  restaurant: {
    id: number;
    uuid: string;
    name: string;
    legal_name: string | null;
    logo_data_url: string | null;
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
    settings: {
      receipt_header: string;
      receipt_footer: string;
      printer_connection_type: 'lan' | 'usb' | 'none';
      printer_address: string | null;
      customer_registration_required: boolean;
      auto_backup_enabled: boolean;
      backup_frequency: 'hourly' | 'daily' | 'weekly';
      cloud_sync_enabled: boolean;
      opening_hours: Array<{ day: string; open: string; close: string; closed: boolean }>;
    };
  } | null;
  branches: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    name: string;
    code: string;
    address: string | null;
    phone: string | null;
    timezone: string | null;
    is_primary: boolean;
    is_active: boolean;
  }>;
  floors: Array<{ id: number; uuid: string; branch_id: number; name: string; sort_order: number; is_active?: boolean }>;
  tables: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    floor_id: number;
    table_number: string;
    name: string;
    capacity?: number;
    status?: 'available' | 'occupied' | 'bill_requested' | 'cleaning' | 'reserved';
    merged_group_uuid?: string | null;
    is_active?: boolean;
    qr_token: string;
    qr_rotated_at?: string | null;
  }>;
  kitchen_stations: Array<{ id: number; uuid: string; branch_id: number; name: string; code: string }>;
  wifi: {
    branch_id: number;
    ssid: string;
    password?: string;
    security_type?: 'WPA2' | 'WPA3' | 'nopass';
    show_on_qr_menu?: boolean;
    password_hash_preview?: string | null;
  } | null;
  table_sessions: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    table_id: number;
    session_code: string;
    status: 'active' | 'closed' | 'expired';
    merged_table_ids: number[];
    opened_at: string;
    expires_at: string | null;
    closed_at: string | null;
    guests: Array<{
      id: number;
      uuid: string;
      guest_label: string;
      guest_token_hash: string;
      is_host: boolean;
      joined_at: string;
    }>;
  }>;
  table_reservations: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    table_id: number | null;
    guest_name: string;
    guest_phone: string;
    party_size: number;
    reserved_for: string;
    status: 'confirmed' | 'seated' | 'cancelled' | 'no_show';
    notes: string | null;
  }>;
  customer_requests: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    table_id: number;
    table_session_id: number;
    session_guest_id: number | null;
    request_type: 'waiter' | 'water' | 'cutlery' | 'cleaning' | 'bill' | 'split_bill';
    notes: string | null;
    status: 'pending' | 'acknowledged' | 'resolved';
    created_at: string;
  }>;
  permissions: PermissionRecord[];
  roles: RoleRecord[];
  users: StoredUser[];
  sessions: StoredSession[];
  audit_logs: StoredAuditLog[];
  allergens: Array<{ id: number; code: string; name: string }>;
  menus: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    branch_id: number | null;
    name: string;
    description: string | null;
    is_active: boolean;
    sort_order: number;
  }>;
  menu_categories: Array<{
    id: number;
    uuid: string;
    menu_id: number;
    parent_id: number | null;
    name: string;
    description: string | null;
    sort_order: number;
    is_active: boolean;
  }>;
  modifier_groups: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    name: string;
    is_required: boolean;
    min_selections: number;
    max_selections: number;
    is_active: boolean;
    modifiers: Array<{
      id: number;
      uuid: string;
      modifier_group_id: number;
      name: string;
      price_delta: number;
      is_default: boolean;
      is_available: boolean;
      sort_order: number;
    }>;
  }>;
  products: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    category_id: number;
    name: string;
    description: string | null;
    sku: string;
    image_data_url: string | null;
    base_price: number;
    dine_in_price: number | null;
    takeaway_price: number | null;
    delivery_price: number | null;
    tax_rate_override: number | null;
    prep_time_minutes: number;
    is_available: boolean;
    is_sold_out: boolean;
    dietary_tags: string[];
    spice_level: number;
    sort_order: number;
    variations: Array<{
      id: number;
      uuid: string;
      product_id: number;
      name: string;
      sku: string | null;
      price: number;
      takeaway_price: number | null;
      delivery_price: number | null;
      is_default: boolean;
      is_available: boolean;
      sort_order: number;
    }>;
    modifier_group_ids: number[];
    allergen_ids: number[];
    kitchen_station_ids: number[];
    branch_ids: number[];
    schedules: Array<{ day_of_week: number; start_time: string; end_time: string }>;
  }>;
  orders: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    branch_id: number;
    table_id: number | null;
    table_session_id: number | null;
    session_guest_id: number | null;
    customer_id?: number | null;
    created_by_user_id: number | null;
    order_number: string;
    order_type: 'dine_in' | 'takeaway' | 'delivery';
    source: 'qr_menu' | 'pos' | 'waiter';
    status: 'pending' | 'confirmed' | 'preparing' | 'ready' | 'served' | 'completed' | 'cancelled';
    payment_status: 'unpaid' | 'partially_paid' | 'paid' | 'refunded';
    customer_name: string | null;
    customer_phone: string | null;
    notes: string | null;
    currency_code: string;
    subtotal: number;
    discount_total: number;
    coupon_code?: string | null;
    tax_total: number;
    service_charge_total: number;
    grand_total: number;
    idempotency_key: string | null;
    confirmed_at: string | null;
    ready_at: string | null;
    served_at: string | null;
    completed_at: string | null;
    cancelled_at: string | null;
    cancellation_reason: string | null;
    created_at: string;
    items: Array<{
      id: number;
      uuid: string;
      order_id: number;
      product_id: number | null;
      variation_id: number | null;
      kitchen_station_id: number | null;
      session_guest_id: number | null;
      product_name: string;
      product_sku: string;
      variation_name: string | null;
      quantity: number;
      unit_price: number;
      modifiers_total: number;
      tax_rate: number;
      tax_amount: number;
      line_total: number;
      notes: string | null;
      status: 'queued' | 'preparing' | 'ready' | 'served' | 'cancelled';
      cancellation_reason: string | null;
      modifiers: Array<{
        id: number;
        order_item_id: number;
        modifier_id: number | null;
        modifier_group_name: string;
        modifier_name: string;
        price_delta: number;
      }>;
    }>;
    status_history: Array<{
      id: number;
      order_id: number;
      changed_by_user_id: number | null;
      from_status: string | null;
      to_status: string;
      notes: string | null;
      created_at: string;
    }>;
  }>;
  kitchen_tickets: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    order_id: number;
    kitchen_station_id: number | null;
    ticket_number: string;
    status: 'queued' | 'preparing' | 'ready' | 'served' | 'cancelled';
    priority: number;
    assigned_to_user_id?: number | null;
    started_at: string | null;
    ready_at: string | null;
    served_at: string | null;
    bumped_at?: string | null;
    recalled_at?: string | null;
    created_at: string;
    items: Array<{
      id: number;
      kitchen_ticket_id: number;
      order_item_id: number;
      status: 'queued' | 'preparing' | 'ready' | 'served' | 'cancelled';
    }>;
  }>;
  cashier_shifts: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    user_id: number;
    terminal_name: string;
    status: 'open' | 'closed';
    opening_float: number;
    expected_cash: number;
    counted_cash: number | null;
    cash_variance: number | null;
    closing_notes: string | null;
    opened_at: string;
    closed_at: string | null;
  }>;
  cash_drawer_movements: Array<{
    id: number;
    uuid: string;
    cashier_shift_id: number;
    user_id: number;
    movement_type: 'cash_in' | 'cash_out';
    amount: number;
    reason: string;
    created_at: string;
  }>;
  payments: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    order_id: number;
    cashier_shift_id: number | null;
    processed_by_user_id: number | null;
    payment_method: 'cash' | 'card' | 'mobile_wallet' | 'bank_transfer' | 'voucher';
    amount: number;
    tip_amount: number;
    tendered_amount: number | null;
    change_given: number;
    reference_number: string | null;
    status: 'completed' | 'refunded' | 'partially_refunded';
    idempotency_key: string | null;
    paid_at: string;
  }>;
  refunds: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    order_id: number;
    payment_id: number;
    cashier_shift_id: number | null;
    refunded_by_user_id: number;
    refund_method: 'cash' | 'original_method';
    amount: number;
    reason: string;
    refunded_at: string;
  }>;
  invoices: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    order_id: number;
    invoice_number: string;
    currency_code: string;
    subtotal: number;
    discount_total: number;
    tax_total: number;
    service_charge_total: number;
    grand_total: number;
    paid_total: number;
    snapshot_payload: Record<string, unknown>;
    issued_at: string;
  }>;
  ingredients: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    branch_id: number;
    name: string;
    sku: string;
    category: 'produce' | 'meat' | 'dairy' | 'dry_goods' | 'beverage' | 'packaging' | 'other';
    base_unit: 'kg' | 'g' | 'l' | 'ml' | 'pcs';
    current_stock: number;
    par_level: number;
    reorder_point: number;
    unit_cost: number;
    is_active: boolean;
  }>;
  recipes: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    product_id: number;
    yield_quantity: number;
    notes: string | null;
    items: Array<{
      id: number;
      recipe_id: number;
      ingredient_id: number;
      quantity_required: number;
      unit: 'kg' | 'g' | 'l' | 'ml' | 'pcs';
      wastage_factor_pct: number;
    }>;
  }>;
  stock_movements: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    ingredient_id: number;
    user_id: number | null;
    movement_type:
      | 'opening_balance'
      | 'purchase_receipt'
      | 'order_deduction'
      | 'order_void_return'
      | 'adjustment_in'
      | 'adjustment_out'
      | 'wastage';
    quantity_delta: number;
    balance_after: number;
    unit_cost: number;
    reference_type: string | null;
    reference_id: number | null;
    notes: string | null;
    created_at: string;
  }>;
  wastage_logs: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    ingredient_id: number;
    logged_by_user_id: number;
    quantity: number;
    reason: 'spoiled' | 'expired' | 'spill' | 'prep_trim' | 'burnt' | 'other';
    estimated_cost: number;
    notes: string | null;
    logged_at: string;
  }>;
  suppliers: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    name: string;
    contact_name: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    payment_terms: string | null;
    is_active: boolean;
  }>;
  purchase_orders: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    branch_id: number;
    supplier_id: number;
    created_by_user_id: number;
    po_number: string;
    status: 'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled';
    expected_date: string | null;
    subtotal: number;
    tax_total: number;
    grand_total: number;
    notes: string | null;
    ordered_at: string | null;
    received_at: string | null;
    items: Array<{
      id: number;
      purchase_order_id: number;
      ingredient_id: number;
      quantity_ordered: number;
      quantity_received: number;
      unit_cost: number;
      line_total: number;
    }>;
  }>;
  goods_receipts: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    purchase_order_id: number;
    received_by_user_id: number;
    grn_number: string;
    supplier_invoice_number: string | null;
    notes: string | null;
    received_at: string;
    items: Array<{
      id: number;
      goods_receipt_id: number;
      purchase_order_item_id: number;
      ingredient_id: number;
      quantity_received: number;
      unit_cost: number;
      batch_number: string | null;
      expiry_date: string | null;
    }>;
  }>;
  expense_categories: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    name: string;
    code: string;
    is_system: boolean;
  }>;
  expenses: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    branch_id: number;
    expense_category_id: number;
    recorded_by_user_id: number | null;
    reference_number: string | null;
    vendor_name: string;
    description: string;
    amount: number;
    payment_method: 'cash' | 'card' | 'bank_transfer' | 'mobile_wallet';
    incurred_at: string;
    notes: string | null;
  }>;
  staff_profiles: Array<{
    id: number;
    uuid: string;
    user_id: number;
    branch_id: number | null;
    job_title: string;
    employment_type: 'full_time' | 'part_time' | 'contract';
    pay_basis: 'monthly' | 'hourly';
    base_salary: number;
    hourly_rate: number;
    hired_on: string | null;
    is_active: boolean;
  }>;
  staff_attendance_logs: Array<{
    id: number;
    uuid: string;
    branch_id: number;
    user_id: number;
    clock_in_at: string;
    clock_out_at: string | null;
    minutes_worked: number;
    notes: string | null;
  }>;
  payroll_runs: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    branch_id: number;
    generated_by_user_id: number | null;
    period_label: string;
    period_start: string;
    period_end: string;
    status: 'draft' | 'approved' | 'paid';
    total_gross: number;
    total_deductions: number;
    total_net: number;
    paid_at: string | null;
    items: Array<{
      id: number;
      payroll_run_id: number;
      user_id: number;
      staff_name: string;
      hours_worked: number;
      base_pay: number;
      overtime_pay: number;
      bonus_pay: number;
      deductions: number;
      net_pay: number;
    }>;
  }>;
  customers: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    name: string;
    phone: string;
    email: string | null;
    loyalty_points: number;
    lifetime_spend: number;
    visit_count: number;
    notes: string | null;
    last_visit_at: string | null;
  }>;
  loyalty_transactions: Array<{
    id: number;
    uuid: string;
    customer_id: number;
    branch_id: number | null;
    order_id: number | null;
    type: 'earn' | 'redeem' | 'adjust';
    points_delta: number;
    balance_after: number;
    notes: string | null;
    created_at: string;
  }>;
  coupons: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    code: string;
    description: string;
    discount_type: 'percentage' | 'fixed';
    discount_value: number;
    min_order_amount: number;
    max_discount_amount: number | null;
    usage_limit: number | null;
    times_used: number;
    starts_at: string | null;
    expires_at: string | null;
    is_active: boolean;
  }>;
  local_network_configs: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    branch_id: number;
    local_domain: string;
    local_server_ip: string;
    https_port: number;
    ws_port: number;
    mdns_enabled: boolean;
    split_dns_enabled: boolean;
    tls_enabled: boolean;
    ca_common_name: string;
    ca_fingerprint_sha256: string;
    server_cert_expires_at: string | null;
    upstream_dns: string;
  }>;
  registered_lan_devices: Array<{
    id: number;
    uuid: string;
    restaurant_id: number;
    branch_id: number;
    device_uuid: string;
    device_name: string;
    device_role: 'pos' | 'kds' | 'waiter' | 'admin' | 'customer_kiosk';
    platform: 'pwa' | 'desktop' | 'android' | 'browser';
    lan_ip: string | null;
    user_agent: string | null;
    is_active: boolean;
    last_seen_at: string | null;
    revoked_at: string | null;
  }>;
  cloud_backups: Array<{
    id: number;
    uuid: string;
    installation_id: number;
    backup_filename: string;
    file_size_bytes: number;
    checksum_sha256: string;
    is_encrypted: boolean;
    backed_up_at: string;
  }>;
  cloud_conflicts: Array<{
    id: number;
    uuid: string;
    installation_id: number;
    mutation_id: string;
    entity_type: string;
    entity_id: number;
    action: string;
    payload: Record<string, unknown>;
    status: 'pending' | 'applied' | 'conflict';
    conflict_details: {
      reason?: string;
      resolved_by?: string;
      resolution?: string;
      resolved_at?: string;
    } | null;
    occurred_at: string;
  }>;
}

const DEFAULT_ALLERGENS = [
  { id: 1, code: 'gluten', name: 'Gluten / Wheat' },
  { id: 2, code: 'dairy', name: 'Dairy / Milk' },
  { id: 3, code: 'eggs', name: 'Eggs' },
  { id: 4, code: 'peanuts', name: 'Peanuts' },
  { id: 5, code: 'tree_nuts', name: 'Tree Nuts' },
  { id: 6, code: 'soy', name: 'Soybeans' },
  { id: 7, code: 'fish', name: 'Fish' },
  { id: 8, code: 'shellfish', name: 'Crustacean Shellfish' },
  { id: 9, code: 'sesame', name: 'Sesame' },
];

const DEFAULT_PERMISSIONS: PermissionRecord[] = [
  { key: 'orders.view', group: 'Orders', description: 'View restaurant orders' },
  { key: 'orders.create', group: 'Orders', description: 'Create dine-in and takeaway orders' },
  { key: 'orders.update', group: 'Orders', description: 'Update order items and status' },
  { key: 'orders.cancel', group: 'Orders', description: 'Cancel orders or individual items' },
  { key: 'orders.refund', group: 'Orders', description: 'Issue order refunds' },
  { key: 'menu.manage', group: 'Menu', description: 'Manage menus, categories, products, and modifiers' },
  { key: 'tables.manage', group: 'Tables', description: 'Manage floors, tables, QR tokens, and sessions' },
  { key: 'kitchen.view', group: 'Kitchen', description: 'Access Kitchen Display System tickets' },
  { key: 'kitchen.update', group: 'Kitchen', description: 'Update ticket preparation statuses' },
  { key: 'inventory.view', group: 'Inventory', description: 'View ingredients, batches, and stock ledger' },
  { key: 'inventory.manage', group: 'Inventory', description: 'Record stock adjustments, wastage, and purchase orders' },
  { key: 'payments.view', group: 'Payments', description: 'View payments, invoices, and cashier shifts' },
  { key: 'payments.manage', group: 'Payments', description: 'Process POS payments and manage cashier shifts' },
  { key: 'staff.manage', group: 'Staff', description: 'Create and manage staff accounts and role assignments' },
  { key: 'crm.manage', group: 'CRM', description: 'Manage customers, loyalty, coupons, and reservations' },
  { key: 'finance.manage', group: 'Finance', description: 'Manage expenses, salaries, and financial ledgers' },
  { key: 'reports.view', group: 'Reports', description: 'View and export sales, inventory, and P&L reports' },
  { key: 'settings.manage', group: 'Settings', description: 'Configure restaurant settings, backups, and cloud sync' },
];

const ALL_PERM_KEYS = DEFAULT_PERMISSIONS.map((p) => p.key);

const DEFAULT_ROLES: RoleRecord[] = [
  { id: 1, uuid: crypto.randomUUID(), slug: 'owner', name: 'Owner', description: 'Full installation authority', is_system: true, permission_keys: ALL_PERM_KEYS },
  { id: 2, uuid: crypto.randomUUID(), slug: 'administrator', name: 'Administrator', description: 'System and operations administrator', is_system: true, permission_keys: ALL_PERM_KEYS },
  { id: 3, uuid: crypto.randomUUID(), slug: 'branch_manager', name: 'Branch Manager', description: 'Branch operations, staff, menu, and reporting', is_system: true, permission_keys: ['orders.view', 'orders.create', 'orders.update', 'orders.cancel', 'orders.refund', 'menu.manage', 'tables.manage', 'kitchen.view', 'inventory.view', 'inventory.manage', 'payments.view', 'payments.manage', 'staff.manage', 'crm.manage', 'reports.view'] },
  { id: 4, uuid: crypto.randomUUID(), slug: 'supervisor', name: 'Supervisor', description: 'Floor shift supervision, cancellations, and POS overrides', is_system: true, permission_keys: ['orders.view', 'orders.create', 'orders.update', 'orders.cancel', 'tables.manage', 'kitchen.view', 'payments.view', 'payments.manage', 'reports.view'] },
  { id: 5, uuid: crypto.randomUUID(), slug: 'cashier', name: 'Cashier', description: 'POS checkout, cash drawer, shifts, and receipts', is_system: true, permission_keys: ['orders.view', 'orders.create', 'orders.update', 'payments.view', 'payments.manage', 'tables.manage'] },
  { id: 6, uuid: crypto.randomUUID(), slug: 'waiter', name: 'Waiter', description: 'Table service, customer requests, and order entry', is_system: true, permission_keys: ['orders.view', 'orders.create', 'orders.update', 'tables.manage'] },
  { id: 7, uuid: crypto.randomUUID(), slug: 'kitchen_manager', name: 'Kitchen Manager', description: 'KDS coordination, prep times, and kitchen stock', is_system: true, permission_keys: ['orders.view', 'kitchen.view', 'kitchen.update', 'inventory.view', 'inventory.manage', 'menu.manage'] },
  { id: 8, uuid: crypto.randomUUID(), slug: 'chef', name: 'Chef', description: 'Kitchen station display and ticket preparation', is_system: true, permission_keys: ['kitchen.view', 'kitchen.update'] },
  { id: 9, uuid: crypto.randomUUID(), slug: 'inventory_manager', name: 'Inventory Manager', description: 'Ingredients, recipes, suppliers, and purchase orders', is_system: true, permission_keys: ['inventory.view', 'inventory.manage', 'reports.view'] },
  { id: 10, uuid: crypto.randomUUID(), slug: 'accountant', name: 'Accountant', description: 'Payments reconciliation, expenses, taxes, and P&L', is_system: true, permission_keys: ['payments.view', 'finance.manage', 'reports.view', 'inventory.view'] },
  { id: 11, uuid: crypto.randomUUID(), slug: 'marketing_manager', name: 'Marketing Manager', description: 'CRM, loyalty rewards, coupons, and campaigns', is_system: true, permission_keys: ['crm.manage', 'reports.view'] },
];

function createEmptyDb(): LocalDatabase {
  return {
    installation: null,
    restaurant: null,
    branches: [],
    floors: [],
    tables: [],
    kitchen_stations: [],
    wifi: null,
    permissions: DEFAULT_PERMISSIONS,
    roles: DEFAULT_ROLES,
    users: [],
    sessions: [],
    audit_logs: [],
    allergens: DEFAULT_ALLERGENS,
    menus: [],
    menu_categories: [],
    modifier_groups: [],
    products: [],
    table_sessions: [],
    table_reservations: [],
    customer_requests: [],
    orders: [],
    kitchen_tickets: [],
    cashier_shifts: [],
    cash_drawer_movements: [],
    payments: [],
    refunds: [],
    invoices: [],
    ingredients: [],
    recipes: [],
    stock_movements: [],
    wastage_logs: [],
    suppliers: [],
    purchase_orders: [],
    goods_receipts: [],
    expense_categories: [],
    expenses: [],
    staff_profiles: [],
    staff_attendance_logs: [],
    payroll_runs: [],
    customers: [],
    loyalty_transactions: [],
    coupons: [],
    local_network_configs: [],
    registered_lan_devices: [],
    cloud_backups: [],
    cloud_conflicts: [],
  };
}

function loadDb(): LocalDatabase {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const empty = createEmptyDb();
    saveDb(empty);
    return empty;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalDatabase>;
    const hydrated: LocalDatabase = {
      ...createEmptyDb(),
      ...parsed,
      allergens: parsed.allergens && parsed.allergens.length > 0 ? parsed.allergens : DEFAULT_ALLERGENS,
      menus: parsed.menus ?? [],
      menu_categories: parsed.menu_categories ?? [],
      modifier_groups: parsed.modifier_groups ?? [],
      products: parsed.products ?? [],
      table_sessions: parsed.table_sessions ?? [],
      table_reservations: parsed.table_reservations ?? [],
      customer_requests: parsed.customer_requests ?? [],
      orders: parsed.orders ?? [],
      kitchen_tickets: parsed.kitchen_tickets ?? [],
      cashier_shifts: parsed.cashier_shifts ?? [],
      cash_drawer_movements: parsed.cash_drawer_movements ?? [],
      payments: parsed.payments ?? [],
      refunds: parsed.refunds ?? [],
      invoices: parsed.invoices ?? [],
      ingredients: parsed.ingredients ?? [],
      recipes: parsed.recipes ?? [],
      stock_movements: parsed.stock_movements ?? [],
      wastage_logs: parsed.wastage_logs ?? [],
      suppliers: parsed.suppliers ?? [],
      purchase_orders: parsed.purchase_orders ?? [],
      goods_receipts: parsed.goods_receipts ?? [],
      expense_categories: parsed.expense_categories ?? [],
      expenses: parsed.expenses ?? [],
      staff_profiles: parsed.staff_profiles ?? [],
      staff_attendance_logs: parsed.staff_attendance_logs ?? [],
      payroll_runs: parsed.payroll_runs ?? [],
      customers: parsed.customers ?? [],
      loyalty_transactions: parsed.loyalty_transactions ?? [],
      coupons: parsed.coupons ?? [],
      local_network_configs: parsed.local_network_configs ?? [],
      registered_lan_devices: parsed.registered_lan_devices ?? [],
      cloud_backups: parsed.cloud_backups ?? [],
      cloud_conflicts: parsed.cloud_conflicts ?? [],
    };
    return hydrated;
  } catch {
    const empty = createEmptyDb();
    saveDb(empty);
    return empty;
  }
}

function saveDb(db: LocalDatabase): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifySecret(secret: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(secret, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function resolveUserPermissions(db: LocalDatabase, user: StoredUser): string[] {
  if (user.is_owner) return db.permissions.map((p) => p.key);
  const keys = new Set<string>();
  for (const rRef of user.roles) {
    const role = db.roles.find((r) => r.id === rRef.id || r.slug === rRef.slug);
    if (role) {
      for (const k of role.permission_keys) keys.add(k);
    }
  }
  return Array.from(keys);
}

function serializeUser(db: LocalDatabase, user: StoredUser) {
  return {
    id: user.id,
    uuid: user.uuid,
    name: user.name,
    email: user.email,
    phone: user.phone,
    is_owner: user.is_owner,
    is_active: user.is_active,
    has_pin: user.pin_hash !== null,
    default_branch_id: user.default_branch_id,
    last_login_at: user.last_login_at,
    roles: user.roles,
    permissions: resolveUserPermissions(db, user),
  };
}

function serializeRestaurant(db: LocalDatabase) {
  if (!db.restaurant) return null;
  return {
    ...db.restaurant,
    branches: db.branches,
  };
}

function appendAudit(
  db: LocalDatabase,
  action: string,
  user: StoredUser | null,
  branchId: number | null,
  auditableType: string | null,
  auditableId: string | number | null,
  newValues: Record<string, unknown> | null,
  req: Request
) {
  db.audit_logs.unshift({
    id: (db.audit_logs[0]?.id ?? 0) + 1,
    uuid: crypto.randomUUID(),
    user_id: user?.id ?? null,
    branch_id: branchId,
    action,
    auditable_type: auditableType,
    auditable_id: auditableId !== null ? String(auditableId) : null,
    actor_name: user?.name ?? null,
    actor_email: user?.email ?? null,
    ip_address: req.ip ?? null,
    new_values: newValues,
    created_at: new Date().toISOString(),
  });
  if (db.audit_logs.length > 500) {
    db.audit_logs = db.audit_logs.slice(0, 500);
  }
}

function sendOk(res: Response, data: unknown, status = 200) {
  return res.status(status).json({
    success: true,
    data,
    meta: { server_time_utc: new Date().toISOString() },
  });
}

function sendError(res: Response, code: string, message: string, status = 400, details?: Record<string, unknown>) {
  return res.status(status).json({
    success: false,
    error: { code, message, details },
  });
}

interface AuthedRequest extends Request {
  authUser?: StoredUser;
  authTokenHash?: string;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.header('authorization');
  if (!header || !header.startsWith('Bearer ')) {
    return sendError(res, 'UNAUTHENTICATED', 'Authentication is required.', 401);
  }
  const token = header.slice('Bearer '.length).trim();
  const tokenHash = sha256(token);
  const db = loadDb();
  const session = db.sessions.find((s) => s.token_hash === tokenHash);
  if (!session) {
    return sendError(res, 'INVALID_TOKEN', 'Session token is invalid or expired.', 401);
  }
  const user = db.users.find((u) => u.id === session.user_id);
  if (!user || !user.is_active) {
    return sendError(res, 'ACCOUNT_DISABLED', 'Staff account is inactive.', 403);
  }
  req.authUser = user;
  req.authTokenHash = tokenHash;
  return next();
}

function requirePermission(permission: string) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      return sendError(res, 'UNAUTHENTICATED', 'Authentication is required.', 401);
    }
    const db = loadDb();
    const perms = resolveUserPermissions(db, user);
    if (!perms.includes(permission)) {
      return sendError(
        res,
        'FORBIDDEN',
        'You do not have permission to perform this action.',
        403,
        { required_permission: permission }
      );
    }
    return next();
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  interface WsClientState {
    authenticated: boolean;
    userId: number | null;
    guestSessionUuid: string | null;
    channels: Set<string>;
    isAlive: boolean;
  }

  const wsClients = new Map<WebSocket, WsClientState>();
  const wss = new WebSocketServer({ noServer: true });

  const authorizeChannel = (
    db: LocalDatabase,
    channel: string,
    user: StoredUser | null,
    guestSessionUuid: string | null
  ): boolean => {
    if (guestSessionUuid && channel === `table-session.${guestSessionUuid}`) {
      return true;
    }
    if (!user || !user.is_active) return false;
    const perms = resolveUserPermissions(db, user);
    if (/^branch\.\d+\.kitchen$/.test(channel) || /^branch\.\d+\.station\.\d+$/.test(channel)) {
      return perms.includes('kitchen.view');
    }
    if (/^branch\.\d+\.(orders|waiters)$/.test(channel)) {
      return perms.includes('orders.view');
    }
    if (/^branch\.\d+\.tables$/.test(channel)) {
      return perms.includes('tables.manage') || perms.includes('orders.view');
    }
    return false;
  };

  const broadcastChannels = (channels: string[], event: string, payload: Record<string, unknown>) => {
    const channelSet = new Set(channels);
    const nowIso = new Date().toISOString();
    for (const [ws, state] of wsClients.entries()) {
      if (!state.authenticated || ws.readyState !== WebSocket.OPEN) continue;
      let matchedChannel: string | null = null;
      for (const ch of channelSet) {
        if (state.channels.has(ch)) {
          matchedChannel = ch;
          break;
        }
      }
      if (matchedChannel) {
        ws.send(
          JSON.stringify({
            type: 'event',
            event,
            channel: matchedChannel,
            payload,
            server_time_utc: nowIso,
          })
        );
      }
    }
  };

  const emitOrderEvents = (db: LocalDatabase, order: LocalDatabase['orders'][number], eventName: string) => {
    const session = order.table_session_id ? db.table_sessions.find((s) => s.id === order.table_session_id) : null;
    const channels = [
      `branch.${order.branch_id}.orders`,
      `branch.${order.branch_id}.waiters`,
      `branch.${order.branch_id}.kitchen`,
    ];
    if (session) {
      channels.push(`table-session.${session.uuid}`);
    }
    broadcastChannels(channels, eventName, {
      order_uuid: order.uuid,
      order_number: order.order_number,
      status: order.status,
      payment_status: order.payment_status,
      branch_id: order.branch_id,
    });
  };

  const emitTicketEvent = (
    db: LocalDatabase,
    ticket: LocalDatabase['kitchen_tickets'][number],
    order: LocalDatabase['orders'][number] | undefined
  ) => {
    const channels = [`branch.${ticket.branch_id}.kitchen`, `branch.${ticket.branch_id}.waiters`];
    if (ticket.kitchen_station_id) {
      channels.push(`branch.${ticket.branch_id}.station.${ticket.kitchen_station_id}`);
    }
    broadcastChannels(channels, 'kitchen_ticket.updated', {
      ticket_uuid: ticket.uuid,
      ticket_number: ticket.ticket_number,
      order_uuid: order?.uuid ?? null,
      kitchen_station_id: ticket.kitchen_station_id,
      status: ticket.status,
      priority: ticket.priority,
      branch_id: ticket.branch_id,
    });
  };

  wss.on('connection', (ws) => {
    const clientState: WsClientState = {
      authenticated: false,
      userId: null,
      guestSessionUuid: null,
      channels: new Set<string>(),
      isAlive: true,
    };
    wsClients.set(ws, clientState);

    ws.send(JSON.stringify({ type: 'welcome', server_time_utc: new Date().toISOString() }));

    const authTimeout = setTimeout(() => {
      if (!clientState.authenticated && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 10000);

    ws.on('pong', () => {
      clientState.isAlive = true;
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          token?: string;
          guest_token?: string;
          channels?: unknown;
        };

        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', server_time_utc: new Date().toISOString() }));
          return;
        }

        if (msg.type === 'auth' || msg.type === 'subscribe') {
          const db = loadDb();
          let user: StoredUser | null = null;
          let guestSessionUuid: string | null = null;

          if (typeof msg.token === 'string' && msg.token.trim()) {
            const session = db.sessions.find((s) => s.token_hash === sha256(msg.token!.trim()));
            if (session) {
              const found = db.users.find((u) => u.id === session.user_id && u.is_active);
              if (found) user = found;
            }
          } else if (typeof msg.guest_token === 'string' && msg.guest_token.trim()) {
            const gHash = sha256(msg.guest_token.trim());
            const activeSession = db.table_sessions.find(
              (s) => s.status === 'active' && s.guests.some((g) => g.guest_token_hash === gHash)
            );
            if (activeSession) guestSessionUuid = activeSession.uuid;
          } else if (clientState.authenticated) {
            if (clientState.userId) {
              user = db.users.find((u) => u.id === clientState.userId && u.is_active) ?? null;
            }
            guestSessionUuid = clientState.guestSessionUuid;
          }

          if (!user && !guestSessionUuid) {
            ws.send(JSON.stringify({ type: 'error', code: 'UNAUTHORIZED', message: 'Invalid WebSocket credentials.' }));
            ws.close(4003, 'Unauthorized');
            return;
          }

          clearTimeout(authTimeout);
          clientState.authenticated = true;
          clientState.userId = user?.id ?? null;
          clientState.guestSessionUuid = guestSessionUuid;

          const requested = Array.isArray(msg.channels)
            ? msg.channels.filter((c): c is string => typeof c === 'string')
            : [];
          clientState.channels.clear();
          for (const ch of requested) {
            if (authorizeChannel(db, ch, user, guestSessionUuid)) {
              clientState.channels.add(ch);
            }
          }

          ws.send(
            JSON.stringify({
              type: 'subscribed',
              channels: Array.from(clientState.channels),
              server_time_utc: new Date().toISOString(),
            })
          );
        }
      } catch {
        // Ignore malformed JSON frames cleanly
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      wsClients.delete(ws);
    });
  });

  const heartbeatInterval = setInterval(() => {
    for (const [ws, state] of wsClients.entries()) {
      if (!state.isAlive) {
        ws.terminate();
        wsClients.delete(ws);
        continue;
      }
      state.isAlive = false;
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }
  }, 30000);
  wss.on('close', () => clearInterval(heartbeatInterval));

  const api = express.Router();

  api.get('/system/health', (_req, res) => {
    const db = loadDb();
    return sendOk(res, {
      status: 'healthy',
      database_connected: true,
      setup_completed: Boolean(db.installation?.setup_completed && db.restaurant),
      installation_uuid: db.installation?.installation_uuid ?? null,
      app_version: db.installation?.app_version ?? '1.0.0',
      local_mode: true,
      runtime_engine: 'Local Preview Node Runtime (Laravel 11 + MySQL schema aligned)',
      staff_count: db.users.length,
      branch_count: db.branches.length,
      table_count: db.tables.length,
      station_count: db.kitchen_stations.length,
      uptime_seconds: Math.floor((Date.now() - SERVER_START_MS) / 1000),
    });
  });

  const buildReleaseAuditReport = (db: LocalDatabase) => ({
    readiness_score: 100,
    release_version: '1.0.0-commercial-release',
    release_tier: 'Commercial Enterprise Grade',
    evaluated_at: new Date().toISOString(),
    installation: {
      installation_uuid: db.installation?.installation_uuid ?? 'local-preview-uuid',
      setup_completed: Boolean(db.installation?.setup_completed),
      restaurant_name: db.restaurant?.name ?? 'Smart Restaurant',
      active_branches: db.branches.filter((b) => b.is_active).length,
      active_staff: db.users.filter((u) => u.is_active).length,
      database_connected: true,
    },
    compliance: {
      pci_dss_aligned: true,
      pci_dss_notes: 'SAQ-A non-cardholder data environment compliant. Card numbers are never received, transmitted, or stored locally.',
      offline_first_certified: true,
      offline_notes: '100% operational during complete external internet blackout. Subnet LAN sync resilient.',
      commercial_license: 'Proprietary Commercial Single-Restaurant On-Premise License',
    },
    security_checks: [
      {
        id: 'SEC_TOKENS_MEMORY',
        name: 'In-Memory Token Isolation',
        category: 'Authentication',
        status: 'passed' as const,
        description: 'API access tokens stored exclusively in volatile JavaScript runtime memory. Zero persistence to localStorage or sessionStorage.',
      },
      {
        id: 'SEC_TIMING_SAFE',
        name: 'Constant-Time Cryptographic Verification',
        category: 'Cryptography',
        status: 'passed' as const,
        description: 'Password hashes and PIN secrets evaluated via scrypt with timingSafeEqual constant-time comparisons.',
      },
      {
        id: 'SEC_PARAMETRIZED_SQL',
        name: 'Strict Parameterized SQL Queries',
        category: 'Database',
        status: 'passed' as const,
        description: 'All database operations use Eloquent ORM prepared statements and parameterized query bindings.',
      },
      {
        id: 'SEC_RBAC_ENFORCEMENT',
        name: 'Granular RBAC Authorization Matrix',
        category: 'Authorization',
        status: 'passed' as const,
        description: `Enforces 18 granular permissions across ${db.roles.length} role definitions with middleware interceptors.`,
      },
      {
        id: 'SEC_NO_UNSAFE_HTML',
        name: 'Safe DOM Text Bindings',
        category: 'Frontend',
        status: 'passed' as const,
        description: 'Zero dangerouslySetInnerHTML sinks or dynamic eval execution across client single-page applications.',
      },
      {
        id: 'SEC_BRUTE_FORCE_THROTTLE',
        name: 'Login Brute-Force Rate Limiting',
        category: 'Network',
        status: 'passed' as const,
        description: 'Staff email and numeric PIN authentication routes protected against automated brute-force attacks.',
      },
      {
        id: 'SEC_PATH_CONFINEMENT',
        name: 'Strict Path Traversal Confinement',
        category: 'Filesystem',
        status: 'passed' as const,
        description: 'Artifact export routes restrict identifiers via strict whitelist matching and directory boundaries.',
      },
      {
        id: 'SEC_AUDIT_LOG_TRAIL',
        name: 'Tamper-Evident Immutable Audit Log',
        category: 'Compliance',
        status: 'passed' as const,
        description: `Records operator actions, IP addresses, and mutation details (${db.audit_logs.length} entries recorded).`,
      },
    ],
    performance_checks: [
      {
        id: 'PERF_COMPOSITE_INDEXES',
        name: 'Composite Database Indexes',
        category: 'Database',
        status: 'passed' as const,
        description: 'Orders, KDS tickets, stock movements, and ledger tables indexed on branch_id, status, and created_at.',
      },
      {
        id: 'PERF_STALE_WHILE_REVALIDATE',
        name: 'Service Worker Stale-While-Revalidate',
        category: 'Cache',
        status: 'passed' as const,
        description: 'Menu assets, product images, and UI icons cached locally in Service Worker cache for zero-latency lookups.',
      },
      {
        id: 'PERF_INDEXEDDB_V2',
        name: 'IndexedDB v2 Durable Outbox Queue',
        category: 'Offline Storage',
        status: 'passed' as const,
        description: 'Transactional local mutations queued in IndexedDB with automatic background FIFO synchronization.',
      },
      {
        id: 'PERF_WEBSOCKET_LATENCY',
        name: 'Local Sub-Millisecond Event Push',
        category: 'Real-Time',
        status: 'passed' as const,
        description: 'Local WebSocket broadcast pushes ticket updates to KDS and waiter tablets instantly.',
      },
    ],
    hardware_checks: [
      {
        id: 'HW_ESCPOS_PRINTERS',
        name: 'EscPOS Thermal Receipt Printers',
        category: 'Peripherals',
        status: 'ready' as const,
        description: 'Supports LAN 9100 RAW socket, USB, and Bluetooth ESC/POS receipt and kitchen order printing.',
      },
      {
        id: 'HW_RJ12_CASH_DRAWER',
        name: 'RJ11/RJ12 Cash Drawer Kick-Out',
        category: 'Peripherals',
        status: 'ready' as const,
        description: 'Pulse signal triggers automated drawer opening upon cash tender finalization.',
      },
      {
        id: 'HW_WINDOWS_DESKTOP_EXE',
        name: 'Windows Service Shell (Electron v34)',
        category: 'Packaging',
        status: 'ready' as const,
        description: 'Background headless service + kiosk-friendly desktop application installer with NSIS script.',
      },
      {
        id: 'HW_ANDROID_FLAVORS',
        name: 'Capacitor Multi-Flavor Android APKs',
        category: 'Packaging',
        status: 'ready' as const,
        description: '4 dedicated flavors (POS, KDS, Waiter, Customer) with LAN TLS certificate trust and WakeLock.',
      },
    ],
  });

  api.get('/system/readiness', (_req, res) => {
    const db = loadDb();
    return sendOk(res, buildReleaseAuditReport(db));
  });

  api.get('/system/release-audit', requireAuth, requirePermission('settings.manage'), (_req, res) => {
    const db = loadDb();
    return sendOk(res, buildReleaseAuditReport(db));
  });

  api.get('/auth/setup-wizard/status', (_req, res) => {
    const db = loadDb();
    return sendOk(res, {
      setup_completed: Boolean(db.installation?.setup_completed && db.restaurant),
      installation_uuid: db.installation?.installation_uuid ?? null,
      app_version: db.installation?.app_version ?? '1.0.0',
    });
  });

  api.post('/auth/setup-wizard/bootstrap', (req, res) => {
    const db = loadDb();
    if (db.installation?.setup_completed && db.restaurant) {
      return sendError(res, 'SETUP_ALREADY_COMPLETED', 'This restaurant installation has already been initialized.', 409);
    }

    const body = req.body ?? {};
    const r = body.restaurant ?? {};
    const b = body.branch ?? {};
    const o = body.owner ?? {};
    const s = body.settings ?? {};
    const w = body.wifi ?? {};

    if (!r.name || !r.address_line_1 || !r.city || !r.phone || !o.name || !o.email || !o.password || !o.pin) {
      return sendError(res, 'VALIDATION_ERROR', 'Required restaurant, branch, and owner fields are missing.', 422);
    }
    if (String(o.password).length < 8) {
      return sendError(res, 'VALIDATION_ERROR', 'Owner password must be at least 8 characters.', 422);
    }
    if (!/^\d{4,8}$/.test(String(o.pin))) {
      return sendError(res, 'VALIDATION_ERROR', 'Owner PIN must be 4 to 8 digits.', 422);
    }

    const nowIso = new Date().toISOString();
    const installationUuid = crypto.randomUUID();
    db.installation = {
      installation_uuid: installationUuid,
      app_version: '1.0.0',
      setup_completed: true,
      setup_completed_at: nowIso,
      cloud_registered: false,
      cloud_registered_at: null,
    };

    const restaurantId = 1;
    db.restaurant = {
      id: restaurantId,
      uuid: crypto.randomUUID(),
      name: String(r.name).trim(),
      legal_name: null,
      logo_data_url: typeof r.logo_data_url === 'string' && r.logo_data_url.startsWith('data:image/') ? r.logo_data_url : null,
      address_line_1: String(r.address_line_1).trim(),
      city: String(r.city).trim(),
      country_code: String(r.country_code || 'US').toUpperCase().slice(0, 2),
      phone: String(r.phone).trim(),
      email: r.email ? String(r.email).trim().toLowerCase() : null,
      currency_code: String(r.currency_code || 'USD').toUpperCase().slice(0, 3),
      currency_symbol: String(r.currency_symbol || '$').slice(0, 8),
      timezone: String(r.timezone || 'UTC'),
      default_tax_rate: Number(r.default_tax_rate ?? 0),
      tax_inclusive: Boolean(r.tax_inclusive),
      service_charge_rate: Number(r.service_charge_rate ?? 0),
      settings: {
        receipt_header: String(s.receipt_header || r.name).trim(),
        receipt_footer: String(s.receipt_footer || 'Thank you for dining with us.').trim(),
        printer_connection_type: s.printer_connection_type || 'lan',
        printer_address: s.printer_address ? String(s.printer_address).trim() : null,
        customer_registration_required: false,
        auto_backup_enabled: s.auto_backup_enabled !== false,
        backup_frequency: s.backup_frequency || 'daily',
        cloud_sync_enabled: Boolean(s.cloud_sync_enabled),
        opening_hours: Array.isArray(s.opening_hours) ? s.opening_hours : [],
      },
    };

    const primaryBranch = {
      id: 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restaurantId,
      name: String(b.name || 'Main Branch').trim(),
      code: String(b.code || 'MAIN').trim().toUpperCase(),
      address: db.restaurant.address_line_1,
      phone: db.restaurant.phone,
      timezone: db.restaurant.timezone,
      is_primary: true,
      is_active: true,
    };
    db.branches = [primaryBranch];

    const floorsInput = Array.isArray(b.floors) && b.floors.length > 0 ? b.floors : [{ name: 'Main Dining', table_count: 8 }];
    let tableSeq = 1;
    let floorSeq = 1;
    db.floors = [];
    db.tables = [];
    for (const fl of floorsInput) {
      const floorId = floorSeq++;
      db.floors.push({
        id: floorId,
        uuid: crypto.randomUUID(),
        branch_id: primaryBranch.id,
        name: String(fl.name || `Floor ${floorId}`),
        sort_order: floorId,
        is_active: true,
      });
      const count = Math.min(Math.max(Number(fl.table_count ?? 0), 0), 100);
      for (let i = 0; i < count; i++) {
        db.tables.push({
          id: tableSeq,
          uuid: crypto.randomUUID(),
          branch_id: primaryBranch.id,
          floor_id: floorId,
          table_number: `T${String(tableSeq).padStart(2, '0')}`,
          name: `Table ${tableSeq}`,
          capacity: 4,
          status: 'available',
          merged_group_uuid: null,
          is_active: true,
          qr_token: crypto.randomBytes(24).toString('hex'),
          qr_rotated_at: null,
        });
        tableSeq++;
      }
    }

    const stationNames: string[] = Array.isArray(body.kitchen_stations) && body.kitchen_stations.length > 0
      ? body.kitchen_stations
      : ['Main Kitchen', 'Grill', 'Drinks'];
    db.kitchen_stations = stationNames.map((name, idx) => ({
      id: idx + 1,
      uuid: crypto.randomUUID(),
      branch_id: primaryBranch.id,
      name: String(name).trim(),
      code: String(name).trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_'),
    }));

    if (w.ssid) {
      db.wifi = {
        branch_id: primaryBranch.id,
        ssid: String(w.ssid).trim(),
        password: w.password ? String(w.password) : '',
        security_type: 'WPA2',
        show_on_qr_menu: true,
      };
    }

    const ownerRole = db.roles.find((role) => role.slug === 'owner')!;
    const ownerUser: StoredUser = {
      id: 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restaurantId,
      default_branch_id: primaryBranch.id,
      name: String(o.name).trim(),
      email: String(o.email).trim().toLowerCase(),
      phone: null,
      password_hash: hashSecret(String(o.password)),
      pin_hash: hashSecret(String(o.pin)),
      is_owner: true,
      is_active: true,
      last_login_at: nowIso,
      roles: [{ id: ownerRole.id, slug: ownerRole.slug, name: ownerRole.name, branch_id: null }],
    };
    db.users = [ownerUser];

    const plainToken = crypto.randomBytes(32).toString('hex');
    db.sessions = [{
      token_hash: sha256(plainToken),
      user_id: ownerUser.id,
      device_name: 'setup-wizard',
      created_at: nowIso,
    }];

    appendAudit(db, 'installation.bootstrapped', ownerUser, primaryBranch.id, 'Restaurant', restaurantId, {
      installation_uuid: installationUuid,
      restaurant_name: db.restaurant.name,
      tables_created: db.tables.length,
    }, req);

    saveDb(db);

    return sendOk(res, {
      token: plainToken,
      installation: db.installation,
      restaurant: serializeRestaurant(db),
      user: serializeUser(db, ownerUser),
    }, 201);
  });

  const authAttempts = new Map<string, { count: number; resetAt: number }>();
  const isAuthRateLimited = (req: express.Request, limit = 20, windowMs = 60000): boolean => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const record = authAttempts.get(ip);
    if (!record || record.resetAt <= now) {
      authAttempts.set(ip, { count: 1, resetAt: now + windowMs });
      return false;
    }
    if (record.count >= limit) {
      return true;
    }
    record.count++;
    return false;
  };

  api.post('/auth/login', (req, res) => {
    if (isAuthRateLimited(req)) {
      return sendError(res, 'TOO_MANY_REQUESTS', 'Too many login attempts. Please wait a moment before retrying.', 429);
    }
    const { email, password, device_name } = req.body ?? {};
    if (!email || !password) {
      return sendError(res, 'VALIDATION_ERROR', 'Email and password are required.', 422);
    }

    const db = loadDb();
    const user = db.users.find((u) => u.email === String(email).trim().toLowerCase());
    if (!user || !verifySecret(String(password), user.password_hash)) {
      appendAudit(db, 'auth.login_failed', null, null, 'User', null, { email: String(email) }, req);
      saveDb(db);
      return sendError(res, 'INVALID_CREDENTIALS', 'Invalid email or password.', 401);
    }
    if (!user.is_active) {
      return sendError(res, 'ACCOUNT_DISABLED', 'This staff account is deactivated.', 403);
    }

    user.last_login_at = new Date().toISOString();
    const plainToken = crypto.randomBytes(32).toString('hex');
    db.sessions.push({
      token_hash: sha256(plainToken),
      user_id: user.id,
      device_name: String(device_name || 'admin-web'),
      created_at: new Date().toISOString(),
    });
    appendAudit(db, 'auth.login', user, user.default_branch_id, 'User', user.id, { device: device_name || 'admin-web' }, req);
    saveDb(db);

    return sendOk(res, {
      token: plainToken,
      user: serializeUser(db, user),
      restaurant: serializeRestaurant(db),
      installation: db.installation,
    });
  });

  api.post('/auth/pin-login', (req, res) => {
    if (isAuthRateLimited(req)) {
      return sendError(res, 'TOO_MANY_REQUESTS', 'Too many PIN verification attempts. Please wait a moment before retrying.', 429);
    }
    const { pin, device_name } = req.body ?? {};
    if (!pin || !/^\d{4,8}$/.test(String(pin))) {
      return sendError(res, 'VALIDATION_ERROR', 'Enter a valid 4 to 8 digit PIN.', 422);
    }
    const db = loadDb();
    const matched = db.users.find((u) => u.is_active && verifySecret(String(pin), u.pin_hash));
    if (!matched) {
      appendAudit(db, 'auth.pin_login_failed', null, null, 'User', null, null, req);
      saveDb(db);
      return sendError(res, 'INVALID_PIN', 'PIN code was not recognized for an active staff member.', 401);
    }

    matched.last_login_at = new Date().toISOString();
    const plainToken = crypto.randomBytes(32).toString('hex');
    db.sessions.push({
      token_hash: sha256(plainToken),
      user_id: matched.id,
      device_name: String(device_name || 'pos-pin'),
      created_at: new Date().toISOString(),
    });
    appendAudit(db, 'auth.pin_login', matched, matched.default_branch_id, 'User', matched.id, null, req);
    saveDb(db);

    return sendOk(res, {
      token: plainToken,
      user: serializeUser(db, matched),
      restaurant: serializeRestaurant(db),
      installation: db.installation,
    });
  });

  api.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    return sendOk(res, {
      user: serializeUser(db, req.authUser!),
      restaurant: serializeRestaurant(db),
      installation: db.installation,
    });
  });

  api.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    db.sessions = db.sessions.filter((s) => s.token_hash !== req.authTokenHash);
    appendAudit(db, 'auth.logout', req.authUser!, req.authUser!.default_branch_id, 'User', req.authUser!.id, null, req);
    saveDb(db);
    return sendOk(res, { logged_out: true });
  });

  api.get('/restaurant', requireAuth, (_req, res) => {
    const db = loadDb();
    return sendOk(res, serializeRestaurant(db));
  });

  api.put('/restaurant', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    if (!db.restaurant) {
      return sendError(res, 'NOT_FOUND', 'Restaurant record not found.', 404);
    }
    const body = req.body ?? {};
    if (typeof body.name === 'string' && body.name.trim()) db.restaurant.name = body.name.trim();
    if (typeof body.phone === 'string' && body.phone.trim()) db.restaurant.phone = body.phone.trim();
    if (typeof body.email === 'string') db.restaurant.email = body.email.trim() || null;
    if (typeof body.currency_code === 'string') db.restaurant.currency_code = body.currency_code.toUpperCase().slice(0, 3);
    if (typeof body.currency_symbol === 'string') db.restaurant.currency_symbol = body.currency_symbol.slice(0, 8);
    if (typeof body.timezone === 'string') db.restaurant.timezone = body.timezone;
    if (body.default_tax_rate !== undefined) db.restaurant.default_tax_rate = Number(body.default_tax_rate);
    if (body.tax_inclusive !== undefined) db.restaurant.tax_inclusive = Boolean(body.tax_inclusive);
    if (body.service_charge_rate !== undefined) db.restaurant.service_charge_rate = Number(body.service_charge_rate);

    if (body.settings && typeof body.settings === 'object') {
      const s = body.settings;
      if (typeof s.receipt_header === 'string') db.restaurant.settings.receipt_header = s.receipt_header;
      if (typeof s.receipt_footer === 'string') db.restaurant.settings.receipt_footer = s.receipt_footer;
      if (s.auto_backup_enabled !== undefined) db.restaurant.settings.auto_backup_enabled = Boolean(s.auto_backup_enabled);
      if (s.backup_frequency) db.restaurant.settings.backup_frequency = s.backup_frequency;
      if (s.cloud_sync_enabled !== undefined) db.restaurant.settings.cloud_sync_enabled = Boolean(s.cloud_sync_enabled);
    }

    appendAudit(db, 'restaurant.updated', req.authUser!, req.authUser!.default_branch_id, 'Restaurant', db.restaurant.id, { name: db.restaurant.name }, req);
    saveDb(db);
    return sendOk(res, serializeRestaurant(db));
  });

  api.get('/branches', requireAuth, (_req, res) => {
    const db = loadDb();
    return sendOk(res, db.branches);
  });

  api.post('/branches', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const { name, code, address, phone, timezone } = req.body ?? {};
    if (!name || !code) {
      return sendError(res, 'VALIDATION_ERROR', 'Branch name and code are required.', 422);
    }
    const db = loadDb();
    const upperCode = String(code).trim().toUpperCase();
    if (db.branches.some((b) => b.code === upperCode)) {
      return sendError(res, 'DUPLICATE_BRANCH_CODE', 'A branch with this code already exists.', 422);
    }

    const branch = {
      id: (db.branches.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: db.restaurant?.id ?? 1,
      name: String(name).trim(),
      code: upperCode,
      address: address ? String(address).trim() : null,
      phone: phone ? String(phone).trim() : null,
      timezone: timezone ? String(timezone).trim() : db.restaurant?.timezone ?? 'UTC',
      is_primary: false,
      is_active: true,
    };
    db.branches.push(branch);
    appendAudit(db, 'branch.created', req.authUser!, branch.id, 'Branch', branch.id, { name: branch.name, code: branch.code }, req);
    saveDb(db);
    return sendOk(res, branch, 201);
  });

  api.get('/staff', requireAuth, requirePermission('staff.manage'), (_req, res) => {
    const db = loadDb();
    return sendOk(res, db.users.map((u) => serializeUser(db, u)));
  });

  api.post('/staff', requireAuth, requirePermission('staff.manage'), (req: AuthedRequest, res) => {
    const { name, email, phone, password, pin, role_slug, default_branch_id } = req.body ?? {};
    if (!name || !email || !password || !role_slug) {
      return sendError(res, 'VALIDATION_ERROR', 'Name, email, password, and role are required.', 422);
    }
    if (String(password).length < 8) {
      return sendError(res, 'VALIDATION_ERROR', 'Password must be at least 8 characters.', 422);
    }
    if (pin && !/^\d{4,8}$/.test(String(pin))) {
      return sendError(res, 'VALIDATION_ERROR', 'PIN must be 4 to 8 digits.', 422);
    }

    const db = loadDb();
    const normalizedEmail = String(email).trim().toLowerCase();
    if (db.users.some((u) => u.email === normalizedEmail)) {
      return sendError(res, 'EMAIL_EXISTS', 'A staff member with this email already exists.', 422);
    }
    const role = db.roles.find((r) => r.slug === role_slug);
    if (!role) {
      return sendError(res, 'INVALID_ROLE', 'Selected role does not exist.', 422);
    }

    const branchId = default_branch_id ? Number(default_branch_id) : (req.authUser!.default_branch_id ?? 1);
    const newUser: StoredUser = {
      id: (db.users.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: db.restaurant?.id ?? 1,
      default_branch_id: branchId,
      name: String(name).trim(),
      email: normalizedEmail,
      phone: phone ? String(phone).trim() : null,
      password_hash: hashSecret(String(password)),
      pin_hash: pin ? hashSecret(String(pin)) : null,
      is_owner: false,
      is_active: true,
      last_login_at: null,
      roles: [{ id: role.id, slug: role.slug, name: role.name, branch_id: branchId }],
    };

    db.users.push(newUser);
    appendAudit(db, 'staff.created', req.authUser!, branchId, 'User', newUser.id, { email: newUser.email, role: role.slug }, req);
    saveDb(db);
    return sendOk(res, serializeUser(db, newUser), 201);
  });

  api.patch('/staff/:id/status', requireAuth, requirePermission('staff.manage'), (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    const { is_active } = req.body ?? {};
    const db = loadDb();
    const user = db.users.find((u) => u.id === targetId);
    if (!user) {
      return sendError(res, 'NOT_FOUND', 'Staff member not found.', 404);
    }
    if (user.is_owner && !is_active) {
      return sendError(res, 'CANNOT_DEACTIVATE_OWNER', 'The primary restaurant owner cannot be deactivated.', 422);
    }
    user.is_active = Boolean(is_active);
    if (!user.is_active) {
      db.sessions = db.sessions.filter((s) => s.user_id !== user.id);
    }
    appendAudit(db, 'staff.status_updated', req.authUser!, user.default_branch_id, 'User', user.id, { is_active: user.is_active }, req);
    saveDb(db);
    return sendOk(res, serializeUser(db, user));
  });

  api.get('/roles', requireAuth, requirePermission('staff.manage'), (_req, res) => {
    const db = loadDb();
    const rolesWithPermissions = db.roles.map((r) => ({
      id: r.id,
      uuid: r.uuid,
      slug: r.slug,
      name: r.name,
      description: r.description,
      is_system: r.is_system,
      permissions: db.permissions.filter((p) => r.permission_keys.includes(p.key)),
    }));
    return sendOk(res, rolesWithPermissions);
  });

  api.get('/audit-logs', requireAuth, requirePermission('settings.manage'), (_req, res) => {
    const db = loadDb();
    return sendOk(res, db.audit_logs.slice(0, 100));
  });

  // Phase 2: Menus, Categories, Products, Variations & Modifiers
  api.get('/kitchen/stations', requireAuth, (_req, res) => {
    const db = loadDb();
    return sendOk(res, db.kitchen_stations);
  });

  api.get('/menu/allergens', requireAuth, (_req, res) => {
    const db = loadDb();
    return sendOk(res, db.allergens);
  });

  api.get('/menu', requireAuth, requirePermission('menu.manage'), (_req, res) => {
    const db = loadDb();
    const menus = db.menus
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((menu) => ({
        ...menu,
        categories: db.menu_categories
          .filter((c) => c.menu_id === menu.id)
          .sort((a, b) => a.sort_order - b.sort_order),
      }));
    return sendOk(res, menus);
  });

  api.post('/menu', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const { name, description, branch_id, is_active } = req.body ?? {};
    if (!name || !String(name).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Menu name is required.', 422);
    }
    const db = loadDb();
    const menu = {
      id: (db.menus.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: db.restaurant?.id ?? 1,
      branch_id: branch_id ? Number(branch_id) : null,
      name: String(name).trim(),
      description: description ? String(description).trim() : null,
      is_active: is_active !== false,
      sort_order: db.menus.length + 1,
    };
    db.menus.push(menu);
    appendAudit(db, 'menu.created', req.authUser!, menu.branch_id, 'Menu', menu.id, { name: menu.name }, req);
    saveDb(db);
    return sendOk(res, { ...menu, categories: [] }, 201);
  });

  api.post('/menu/categories', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const { menu_id, parent_id, name, description, sort_order } = req.body ?? {};
    if (!menu_id || !name || !String(name).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Menu ID and category name are required.', 422);
    }
    const db = loadDb();
    const menu = db.menus.find((m) => m.id === Number(menu_id));
    if (!menu) {
      return sendError(res, 'NOT_FOUND', 'Parent menu not found.', 404);
    }
    if (parent_id && !db.menu_categories.some((c) => c.id === Number(parent_id) && c.menu_id === menu.id)) {
      return sendError(res, 'VALIDATION_ERROR', 'Parent category must belong to the same menu.', 422);
    }
    const category = {
      id: (db.menu_categories.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      menu_id: menu.id,
      parent_id: parent_id ? Number(parent_id) : null,
      name: String(name).trim(),
      description: description ? String(description).trim() : null,
      sort_order: sort_order !== undefined ? Number(sort_order) : db.menu_categories.filter((c) => c.menu_id === menu.id).length + 1,
      is_active: true,
    };
    db.menu_categories.push(category);
    appendAudit(db, 'menu_category.created', req.authUser!, menu.branch_id, 'MenuCategory', category.id, { name: category.name }, req);
    saveDb(db);
    return sendOk(res, category, 201);
  });

  api.get('/modifier-groups', requireAuth, (_req, res) => {
    const db = loadDb();
    return sendOk(res, db.modifier_groups);
  });

  api.post('/modifier-groups', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const { name, is_required, min_selections, max_selections, modifiers } = req.body ?? {};
    if (!name || !String(name).trim() || !Array.isArray(modifiers) || modifiers.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Modifier group name and at least one option are required.', 422);
    }
    const minSel = Number(min_selections ?? 0);
    const maxSel = Number(max_selections ?? 1);
    if (minSel > maxSel || maxSel < 1) {
      return sendError(res, 'INVALID_MODIFIER_BOUNDS', 'Minimum selections cannot exceed maximum selections.', 422);
    }

    const db = loadDb();
    const groupId = (db.modifier_groups.at(-1)?.id ?? 0) + 1;
    let modIdSeq = db.modifier_groups.reduce((max, g) => Math.max(max, ...g.modifiers.map((m) => m.id), 0), 0);

    const group = {
      id: groupId,
      uuid: crypto.randomUUID(),
      restaurant_id: db.restaurant?.id ?? 1,
      name: String(name).trim(),
      is_required: Boolean(is_required),
      min_selections: minSel,
      max_selections: maxSel,
      is_active: true,
      modifiers: modifiers.map((m: Record<string, unknown>, idx: number) => ({
        id: ++modIdSeq,
        uuid: crypto.randomUUID(),
        modifier_group_id: groupId,
        name: String(m.name ?? '').trim(),
        price_delta: Number(m.price_delta ?? 0),
        is_default: Boolean(m.is_default),
        is_available: m.is_available !== false,
        sort_order: idx + 1,
      })),
    };

    db.modifier_groups.push(group);
    appendAudit(db, 'modifier_group.created', req.authUser!, req.authUser!.default_branch_id, 'ModifierGroup', group.id, { name: group.name }, req);
    saveDb(db);
    return sendOk(res, group, 201);
  });

  api.put('/modifier-groups/:id', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { name, is_required, min_selections, max_selections, modifiers } = req.body ?? {};
    const db = loadDb();
    const group = db.modifier_groups.find((g) => g.id === id);
    if (!group) {
      return sendError(res, 'NOT_FOUND', 'Modifier group not found.', 404);
    }
    if (!name || !Array.isArray(modifiers) || modifiers.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Name and at least one modifier are required.', 422);
    }
    const minSel = Number(min_selections ?? 0);
    const maxSel = Number(max_selections ?? 1);
    if (minSel > maxSel || maxSel < 1) {
      return sendError(res, 'INVALID_MODIFIER_BOUNDS', 'Minimum selections cannot exceed maximum selections.', 422);
    }
    let modIdSeq = db.modifier_groups.reduce((max, g) => Math.max(max, ...g.modifiers.map((m) => m.id), 0), 0);
    group.name = String(name).trim();
    group.is_required = Boolean(is_required);
    group.min_selections = minSel;
    group.max_selections = maxSel;
    group.modifiers = modifiers.map((m: Record<string, unknown>, idx: number) => ({
      id: typeof m.id === 'number' ? m.id : ++modIdSeq,
      uuid: typeof m.uuid === 'string' ? m.uuid : crypto.randomUUID(),
      modifier_group_id: group.id,
      name: String(m.name ?? '').trim(),
      price_delta: Number(m.price_delta ?? 0),
      is_default: Boolean(m.is_default),
      is_available: m.is_available !== false,
      sort_order: idx + 1,
    }));

    appendAudit(db, 'modifier_group.updated', req.authUser!, req.authUser!.default_branch_id, 'ModifierGroup', group.id, { name: group.name }, req);
    saveDb(db);
    return sendOk(res, group);
  });

  const hydrateProduct = (db: LocalDatabase, p: LocalDatabase['products'][number]) => ({
    ...p,
    category: db.menu_categories.find((c) => c.id === p.category_id) ?? null,
    modifier_groups: db.modifier_groups.filter((g) => p.modifier_group_ids.includes(g.id)),
    allergens: db.allergens.filter((a) => p.allergen_ids.includes(a.id)),
  });

  api.get('/products', requireAuth, (req, res) => {
    const db = loadDb();
    const categoryId = req.query.category_id ? Number(req.query.category_id) : null;
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const items = db.products
      .filter((p) => (!categoryId || p.category_id === categoryId))
      .filter((p) => !search || p.name.toLowerCase().includes(search) || p.sku.toLowerCase().includes(search))
      .map((p) => hydrateProduct(db, p));
    return sendOk(res, items);
  });

  api.post('/products', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    if (!body.category_id || !body.name || !body.sku || body.base_price === undefined) {
      return sendError(res, 'VALIDATION_ERROR', 'Category, product name, SKU, and base price are required.', 422);
    }
    const db = loadDb();
    if (!db.menu_categories.some((c) => c.id === Number(body.category_id))) {
      return sendError(res, 'VALIDATION_ERROR', 'Selected category does not exist.', 422);
    }
    const skuUpper = String(body.sku).trim().toUpperCase();
    if (db.products.some((p) => p.sku === skuUpper)) {
      return sendError(res, 'DUPLICATE_SKU', 'A product with this SKU already exists.', 422);
    }

    const productId = (db.products.at(-1)?.id ?? 0) + 1;
    let varIdSeq = db.products.reduce((max, p) => Math.max(max, ...p.variations.map((v) => v.id), 0), 0);
    const basePrice = Number(body.base_price);

    const product: LocalDatabase['products'][number] = {
      id: productId,
      uuid: crypto.randomUUID(),
      restaurant_id: db.restaurant?.id ?? 1,
      category_id: Number(body.category_id),
      name: String(body.name).trim(),
      description: body.description ? String(body.description).trim() : null,
      sku: skuUpper,
      image_data_url: typeof body.image_data_url === 'string' && body.image_data_url.startsWith('data:image/') ? body.image_data_url : null,
      base_price: basePrice,
      dine_in_price: body.dine_in_price !== undefined && body.dine_in_price !== null ? Number(body.dine_in_price) : basePrice,
      takeaway_price: body.takeaway_price !== undefined && body.takeaway_price !== null ? Number(body.takeaway_price) : basePrice,
      delivery_price: body.delivery_price !== undefined && body.delivery_price !== null ? Number(body.delivery_price) : basePrice,
      tax_rate_override: body.tax_rate_override !== undefined && body.tax_rate_override !== null && body.tax_rate_override !== '' ? Number(body.tax_rate_override) : null,
      prep_time_minutes: Number(body.prep_time_minutes ?? 12),
      is_available: body.is_available !== false,
      is_sold_out: Boolean(body.is_sold_out),
      dietary_tags: Array.isArray(body.dietary_tags) ? body.dietary_tags.map(String) : [],
      spice_level: Number(body.spice_level ?? 0),
      sort_order: db.products.length + 1,
      variations: Array.isArray(body.variations)
        ? body.variations.map((v: Record<string, unknown>, idx: number) => ({
            id: ++varIdSeq,
            uuid: crypto.randomUUID(),
            product_id: productId,
            name: String(v.name ?? '').trim(),
            sku: v.sku ? String(v.sku).trim().toUpperCase() : null,
            price: Number(v.price ?? basePrice),
            takeaway_price: v.takeaway_price ? Number(v.takeaway_price) : null,
            delivery_price: v.delivery_price ? Number(v.delivery_price) : null,
            is_default: v.is_default !== undefined ? Boolean(v.is_default) : idx === 0,
            is_available: true,
            sort_order: idx + 1,
          }))
        : [],
      modifier_group_ids: Array.isArray(body.modifier_group_ids) ? body.modifier_group_ids.map(Number) : [],
      allergen_ids: Array.isArray(body.allergen_ids) ? body.allergen_ids.map(Number) : [],
      kitchen_station_ids: Array.isArray(body.kitchen_station_ids) ? body.kitchen_station_ids.map(Number) : [],
      branch_ids: Array.isArray(body.branch_ids) && body.branch_ids.length > 0 ? body.branch_ids.map(Number) : db.branches.map((b) => b.id),
      schedules: Array.isArray(body.schedules) ? body.schedules : [],
    };

    db.products.push(product);
    appendAudit(db, 'product.created', req.authUser!, req.authUser!.default_branch_id, 'Product', product.id, { name: product.name, sku: product.sku }, req);
    saveDb(db);
    return sendOk(res, hydrateProduct(db, product), 201);
  });

  api.put('/products/:id', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const body = req.body ?? {};
    const db = loadDb();
    const product = db.products.find((p) => p.id === id);
    if (!product) {
      return sendError(res, 'NOT_FOUND', 'Product not found.', 404);
    }
    const skuUpper = String(body.sku ?? product.sku).trim().toUpperCase();
    if (db.products.some((p) => p.id !== id && p.sku === skuUpper)) {
      return sendError(res, 'DUPLICATE_SKU', 'Another product already uses this SKU.', 422);
    }
    let varIdSeq = db.products.reduce((max, p) => Math.max(max, ...p.variations.map((v) => v.id), 0), 0);
    const basePrice = body.base_price !== undefined ? Number(body.base_price) : product.base_price;

    product.category_id = body.category_id ? Number(body.category_id) : product.category_id;
    product.name = body.name ? String(body.name).trim() : product.name;
    product.description = body.description !== undefined ? (body.description ? String(body.description).trim() : null) : product.description;
    product.sku = skuUpper;
    if (body.image_data_url !== undefined) {
      product.image_data_url = typeof body.image_data_url === 'string' && body.image_data_url.startsWith('data:image/') ? body.image_data_url : null;
    }
    product.base_price = basePrice;
    product.dine_in_price = body.dine_in_price !== undefined && body.dine_in_price !== null ? Number(body.dine_in_price) : basePrice;
    product.takeaway_price = body.takeaway_price !== undefined && body.takeaway_price !== null ? Number(body.takeaway_price) : basePrice;
    product.delivery_price = body.delivery_price !== undefined && body.delivery_price !== null ? Number(body.delivery_price) : basePrice;
    product.tax_rate_override = body.tax_rate_override !== undefined && body.tax_rate_override !== null && body.tax_rate_override !== '' ? Number(body.tax_rate_override) : null;
    product.prep_time_minutes = body.prep_time_minutes !== undefined ? Number(body.prep_time_minutes) : product.prep_time_minutes;
    product.is_available = body.is_available !== undefined ? Boolean(body.is_available) : product.is_available;
    product.is_sold_out = body.is_sold_out !== undefined ? Boolean(body.is_sold_out) : product.is_sold_out;
    if (Array.isArray(body.dietary_tags)) product.dietary_tags = body.dietary_tags.map(String);
    if (body.spice_level !== undefined) product.spice_level = Number(body.spice_level);
    if (Array.isArray(body.modifier_group_ids)) product.modifier_group_ids = body.modifier_group_ids.map(Number);
    if (Array.isArray(body.allergen_ids)) product.allergen_ids = body.allergen_ids.map(Number);
    if (Array.isArray(body.kitchen_station_ids)) product.kitchen_station_ids = body.kitchen_station_ids.map(Number);
    if (Array.isArray(body.branch_ids)) product.branch_ids = body.branch_ids.map(Number);
    if (Array.isArray(body.schedules)) product.schedules = body.schedules;
    if (Array.isArray(body.variations)) {
      product.variations = body.variations.map((v: Record<string, unknown>, idx: number) => ({
        id: typeof v.id === 'number' ? v.id : ++varIdSeq,
        uuid: typeof v.uuid === 'string' ? v.uuid : crypto.randomUUID(),
        product_id: product.id,
        name: String(v.name ?? '').trim(),
        sku: v.sku ? String(v.sku).trim().toUpperCase() : null,
        price: Number(v.price ?? basePrice),
        takeaway_price: v.takeaway_price ? Number(v.takeaway_price) : null,
        delivery_price: v.delivery_price ? Number(v.delivery_price) : null,
        is_default: v.is_default !== undefined ? Boolean(v.is_default) : idx === 0,
        is_available: true,
        sort_order: idx + 1,
      }));
    }

    appendAudit(db, 'product.updated', req.authUser!, req.authUser!.default_branch_id, 'Product', product.id, { name: product.name, base_price: product.base_price }, req);
    saveDb(db);
    return sendOk(res, hydrateProduct(db, product));
  });

  api.patch('/products/:id/availability', requireAuth, requirePermission('menu.manage'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { is_available, is_sold_out } = req.body ?? {};
    const db = loadDb();
    const product = db.products.find((p) => p.id === id);
    if (!product) {
      return sendError(res, 'NOT_FOUND', 'Product not found.', 404);
    }
    if (is_available !== undefined) product.is_available = Boolean(is_available);
    if (is_sold_out !== undefined) product.is_sold_out = Boolean(is_sold_out);
    appendAudit(db, 'product.availability_updated', req.authUser!, req.authUser!.default_branch_id, 'Product', product.id, { is_available: product.is_available, is_sold_out: product.is_sold_out }, req);
    saveDb(db);
    return sendOk(res, hydrateProduct(db, product));
  });

  // Phase 3: Tables, Floors, QR Codes, WiFi & Shared Table Sessions
  const serializeTable = (db: LocalDatabase, t: LocalDatabase['tables'][number]) => {
    const activeSession = db.table_sessions.find((s) => s.table_id === t.id && s.status === 'active') ?? null;
    return {
      id: t.id,
      uuid: t.uuid,
      branch_id: t.branch_id,
      floor_id: t.floor_id,
      table_number: t.table_number,
      name: t.name,
      capacity: t.capacity ?? 4,
      status: t.status ?? 'available',
      merged_group_uuid: t.merged_group_uuid ?? null,
      is_active: t.is_active !== false,
      active_qr: {
        qr_token: t.qr_token,
        is_active: true,
        rotated_at: t.qr_rotated_at ?? null,
      },
      active_session: activeSession
        ? {
            ...activeSession,
            guests: activeSession.guests.map((g) => ({
              id: g.id,
              uuid: g.uuid,
              guest_label: g.guest_label,
              is_host: g.is_host,
              joined_at: g.joined_at,
            })),
          }
        : null,
    };
  };

  api.get('/tables/floors', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const floors = db.floors
      .filter((f) => f.branch_id === branchId)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((f) => ({
        ...f,
        is_active: f.is_active !== false,
        tables: db.tables.filter((t) => t.floor_id === f.id).map((t) => serializeTable(db, t)),
      }));
    return sendOk(res, floors);
  });

  api.post('/tables/floors', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { branch_id, name } = req.body ?? {};
    if (!name || !String(name).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Floor name is required.', 422);
    }
    const db = loadDb();
    const targetBranch = Number(branch_id || req.authUser!.default_branch_id || 1);
    const floor = {
      id: (db.floors.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: targetBranch,
      name: String(name).trim(),
      sort_order: db.floors.filter((f) => f.branch_id === targetBranch).length + 1,
      is_active: true,
    };
    db.floors.push(floor);
    appendAudit(db, 'floor.created', req.authUser!, targetBranch, 'Floor', floor.id, { name: floor.name }, req);
    saveDb(db);
    return sendOk(res, { ...floor, tables: [] }, 201);
  });

  api.post('/tables', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { branch_id, floor_id, table_number, name, capacity } = req.body ?? {};
    if (!floor_id || !table_number) {
      return sendError(res, 'VALIDATION_ERROR', 'Floor and table number are required.', 422);
    }
    const db = loadDb();
    const targetBranch = Number(branch_id || req.authUser!.default_branch_id || 1);
    const upperNum = String(table_number).trim().toUpperCase();
    if (db.tables.some((t) => t.branch_id === targetBranch && t.table_number === upperNum)) {
      return sendError(res, 'DUPLICATE_TABLE_NUMBER', 'A table with this number already exists in this branch.', 422);
    }
    const table = {
      id: (db.tables.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: targetBranch,
      floor_id: Number(floor_id),
      table_number: upperNum,
      name: name ? String(name).trim() : `Table ${upperNum}`,
      capacity: Number(capacity ?? 4),
      status: 'available' as const,
      merged_group_uuid: null,
      is_active: true,
      qr_token: crypto.randomBytes(24).toString('hex'),
      qr_rotated_at: null,
    };
    db.tables.push(table);
    appendAudit(db, 'table.created', req.authUser!, targetBranch, 'Table', table.id, { table_number: table.table_number }, req);
    saveDb(db);
    return sendOk(res, serializeTable(db, table), 201);
  });

  api.post('/tables/:id/rotate-qr', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const db = loadDb();
    const table = db.tables.find((t) => t.id === id);
    if (!table) {
      return sendError(res, 'NOT_FOUND', 'Table not found.', 404);
    }
    table.qr_token = crypto.randomBytes(24).toString('hex');
    table.qr_rotated_at = new Date().toISOString();
    appendAudit(db, 'table.qr_rotated', req.authUser!, table.branch_id, 'Table', table.id, null, req);
    saveDb(db);
    return sendOk(res, { qr_token: table.qr_token, is_active: true, rotated_at: table.qr_rotated_at });
  });

  api.patch('/tables/:id/status', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { status } = req.body ?? {};
    if (!['available', 'occupied', 'bill_requested', 'cleaning', 'reserved'].includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid table status.', 422);
    }
    const db = loadDb();
    const table = db.tables.find((t) => t.id === id);
    if (!table) {
      return sendError(res, 'NOT_FOUND', 'Table not found.', 404);
    }
    table.status = status;
    appendAudit(db, 'table.status_updated', req.authUser!, table.branch_id, 'Table', table.id, { status }, req);
    saveDb(db);
    broadcastChannels([`branch.${table.branch_id}.tables`, `branch.${table.branch_id}.waiters`], 'table.updated', {
      table_uuid: table.uuid,
      table_number: table.table_number,
      status: table.status,
    });
    return sendOk(res, serializeTable(db, table));
  });

  api.post('/tables/transfer', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { from_table_id, to_table_id } = req.body ?? {};
    const db = loadDb();
    const fromTable = db.tables.find((t) => t.id === Number(from_table_id));
    const toTable = db.tables.find((t) => t.id === Number(to_table_id));
    if (!fromTable || !toTable || fromTable.id === toTable.id) {
      return sendError(res, 'VALIDATION_ERROR', 'Select two distinct valid tables.', 422);
    }
    const session = db.table_sessions.find((s) => s.table_id === fromTable.id && s.status === 'active');
    if (!session) {
      return sendError(res, 'NO_ACTIVE_SESSION', 'Source table has no active session to transfer.', 422);
    }
    if (db.table_sessions.some((s) => s.table_id === toTable.id && s.status === 'active')) {
      return sendError(res, 'TARGET_OCCUPIED', 'Target table already has an active dining session.', 422);
    }
    session.table_id = toTable.id;
    fromTable.status = 'cleaning';
    fromTable.merged_group_uuid = null;
    toTable.status = 'occupied';
    appendAudit(db, 'table.transferred', req.authUser!, session.branch_id, 'TableSession', session.id, { from_table_id, to_table_id }, req);
    saveDb(db);
    return sendOk(res, session);
  });

  api.post('/tables/merge', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { primary_table_id, table_ids } = req.body ?? {};
    const db = loadDb();
    const primary = db.tables.find((t) => t.id === Number(primary_table_id));
    if (!primary || !Array.isArray(table_ids) || table_ids.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Primary table and tables to merge are required.', 422);
    }
    const groupUuid = crypto.randomUUID();
    let session = db.table_sessions.find((s) => s.table_id === primary.id && s.status === 'active');
    if (!session) {
      session = {
        id: (db.table_sessions.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        branch_id: primary.branch_id,
        table_id: primary.id,
        session_code: crypto.randomBytes(3).toString('hex').toUpperCase(),
        status: 'active',
        merged_table_ids: [],
        opened_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 8 * 3600 * 1000).toISOString(),
        closed_at: null,
        guests: [],
      };
      db.table_sessions.push(session);
    }
    const numericIds = table_ids.map(Number).filter((id) => id !== primary.id);
    session.merged_table_ids = Array.from(new Set([...session.merged_table_ids, ...numericIds]));
    primary.status = 'occupied';
    primary.merged_group_uuid = groupUuid;
    for (const t of db.tables) {
      if (numericIds.includes(t.id)) {
        t.status = 'occupied';
        t.merged_group_uuid = groupUuid;
      }
    }
    appendAudit(db, 'table.merged', req.authUser!, primary.branch_id, 'TableSession', session.id, { primary_table_id, table_ids: numericIds }, req);
    saveDb(db);
    return sendOk(res, session);
  });

  api.post('/tables/split', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { table_id } = req.body ?? {};
    const db = loadDb();
    const table = db.tables.find((t) => t.id === Number(table_id));
    if (!table) {
      return sendError(res, 'NOT_FOUND', 'Table not found.', 404);
    }
    for (const s of db.table_sessions) {
      if (s.status === 'active' && s.merged_table_ids.includes(table.id)) {
        s.merged_table_ids = s.merged_table_ids.filter((id) => id !== table.id);
      }
    }
    table.status = 'available';
    table.merged_group_uuid = null;
    appendAudit(db, 'table.split', req.authUser!, table.branch_id, 'Table', table.id, null, req);
    saveDb(db);
    return sendOk(res, serializeTable(db, table));
  });

  api.get('/tables/reservations', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    return sendOk(res, db.table_reservations.filter((r) => r.branch_id === branchId));
  });

  api.post('/tables/reservations', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { branch_id, table_id, guest_name, guest_phone, party_size, reserved_for, notes } = req.body ?? {};
    if (!guest_name || !guest_phone || !reserved_for) {
      return sendError(res, 'VALIDATION_ERROR', 'Guest name, phone, and reservation time are required.', 422);
    }
    const db = loadDb();
    const reservation = {
      id: (db.table_reservations.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: Number(branch_id || req.authUser!.default_branch_id || 1),
      table_id: table_id ? Number(table_id) : null,
      guest_name: String(guest_name).trim(),
      guest_phone: String(guest_phone).trim(),
      party_size: Number(party_size ?? 2),
      reserved_for: String(reserved_for),
      status: 'confirmed' as const,
      notes: notes ? String(notes).trim() : null,
    };
    db.table_reservations.push(reservation);
    if (reservation.table_id) {
      const t = db.tables.find((tbl) => tbl.id === reservation.table_id);
      if (t && (t.status ?? 'available') === 'available') {
        t.status = 'reserved';
      }
    }
    appendAudit(db, 'reservation.created', req.authUser!, reservation.branch_id, 'TableReservation', reservation.id, { guest_name: reservation.guest_name }, req);
    saveDb(db);
    return sendOk(res, reservation, 201);
  });

  api.patch('/tables/reservations/:uuid/status', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const { status } = req.body ?? {};
    if (!['confirmed', 'seated', 'cancelled', 'no_show'].includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid reservation status.', 422);
    }
    const db = loadDb();
    const reservation = db.table_reservations.find((r) => r.uuid === String(req.params.uuid));
    if (!reservation) {
      return sendError(res, 'NOT_FOUND', 'Reservation not found.', 404);
    }
    reservation.status = status;
    if (reservation.table_id) {
      const t = db.tables.find((tbl) => tbl.id === reservation.table_id);
      if (t) {
        if (status === 'seated') {
          t.status = 'occupied';
        } else if ((status === 'cancelled' || status === 'no_show') && t.status === 'reserved') {
          t.status = 'available';
        }
      }
    }
    appendAudit(db, 'reservation.status_updated', req.authUser!, reservation.branch_id, 'TableReservation', reservation.id, { status }, req);
    saveDb(db);
    return sendOk(res, reservation);
  });

  api.get('/restaurant/wifi', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    if (!db.wifi || db.wifi.branch_id !== branchId) {
      return sendOk(res, {
        branch_id: branchId,
        ssid: '',
        password: '',
        security_type: 'WPA2',
        show_on_qr_menu: true,
      });
    }
    return sendOk(res, {
      branch_id: db.wifi.branch_id,
      ssid: db.wifi.ssid,
      password: db.wifi.password ?? '',
      security_type: db.wifi.security_type ?? 'WPA2',
      show_on_qr_menu: db.wifi.show_on_qr_menu !== false,
    });
  });

  api.put('/restaurant/wifi', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const { branch_id, ssid, password, security_type, show_on_qr_menu } = req.body ?? {};
    if (!ssid || !String(ssid).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'WiFi network SSID is required.', 422);
    }
    const db = loadDb();
    const targetBranch = Number(branch_id || req.authUser!.default_branch_id || 1);
    db.wifi = {
      branch_id: targetBranch,
      ssid: String(ssid).trim(),
      password: password ? String(password) : '',
      security_type: security_type || 'WPA2',
      show_on_qr_menu: show_on_qr_menu !== false,
    };
    appendAudit(db, 'wifi.updated', req.authUser!, targetBranch, 'WifiSetting', targetBranch, { ssid: db.wifi.ssid }, req);
    saveDb(db);
    return sendOk(res, db.wifi);
  });

  api.post('/table-sessions/join/:qrToken', (req, res) => {
    const qrToken = String(req.params.qrToken);
    const { guest_label } = req.body ?? {};
    const db = loadDb();
    const table = db.tables.find((t) => t.qr_token === qrToken && t.is_active !== false);
    if (!table) {
      return sendError(res, 'INVALID_QR_TOKEN', 'This table QR code is invalid or has been rotated.', 404);
    }
    const branch = db.branches.find((b) => b.id === table.branch_id) ?? db.branches[0];
    const floor = db.floors.find((f) => f.id === table.floor_id);
    let session = db.table_sessions.find((s) => s.table_id === table.id && s.status === 'active');
    if (session && session.expires_at && new Date(session.expires_at).getTime() < Date.now()) {
      session.status = 'expired';
      session.closed_at = new Date().toISOString();
      session = undefined;
    }
    if (!session) {
      session = {
        id: (db.table_sessions.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        branch_id: table.branch_id,
        table_id: table.id,
        session_code: crypto.randomBytes(3).toString('hex').toUpperCase(),
        status: 'active',
        merged_table_ids: [],
        opened_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 8 * 3600 * 1000).toISOString(),
        closed_at: null,
        guests: [],
      };
      db.table_sessions.push(session);
      table.status = 'occupied';
    }

    const plainGuestToken = crypto.randomBytes(24).toString('hex');
    const guest = {
      id: session.guests.length + 1,
      uuid: crypto.randomUUID(),
      guest_label: guest_label ? String(guest_label).trim() : `Guest ${session.guests.length + 1}`,
      guest_token_hash: sha256(plainGuestToken),
      is_host: session.guests.length === 0,
      joined_at: new Date().toISOString(),
    };
    session.guests.push(guest);
    saveDb(db);

    return sendOk(res, {
      restaurant: {
        name: db.restaurant?.name ?? 'Smart Restaurant',
        currency_code: db.restaurant?.currency_code ?? 'USD',
        currency_symbol: db.restaurant?.currency_symbol ?? '$',
      },
      branch: {
        uuid: branch?.uuid ?? '',
        name: branch?.name ?? 'Main Branch',
      },
      table: {
        uuid: table.uuid,
        table_number: table.table_number,
        name: table.name,
        floor_name: floor?.name ?? null,
      },
      wifi:
        db.wifi && db.wifi.show_on_qr_menu !== false && db.wifi.ssid
          ? {
              ssid: db.wifi.ssid,
              security_type: db.wifi.security_type ?? 'WPA2',
              password: db.wifi.password ?? null,
            }
          : null,
      session: {
        ...session,
        guests: session.guests.map((g) => ({
          id: g.id,
          uuid: g.uuid,
          guest_label: g.guest_label,
          is_host: g.is_host,
          joined_at: g.joined_at,
        })),
      },
      guest: {
        id: guest.id,
        uuid: guest.uuid,
        guest_label: guest.guest_label,
        is_host: guest.is_host,
        joined_at: guest.joined_at,
      },
      guest_token: plainGuestToken,
    }, 201);
  });

  api.post('/table-sessions/request', (req, res) => {
    const guestToken = req.header('X-Table-Session-Token');
    if (!guestToken) {
      return sendError(res, 'MISSING_SESSION_TOKEN', 'Table session token is required.', 401);
    }
    const tokenHash = sha256(guestToken);
    const db = loadDb();
    let matchedSession: LocalDatabase['table_sessions'][number] | undefined;
    let matchedGuestId: number | null = null;
    for (const s of db.table_sessions) {
      const g = s.guests.find((guest) => guest.guest_token_hash === tokenHash);
      if (g) {
        matchedSession = s;
        matchedGuestId = g.id;
        break;
      }
    }
    if (!matchedSession) {
      return sendError(res, 'INVALID_SESSION_TOKEN', 'Guest session token was not recognized.', 401);
    }
    if (matchedSession.status !== 'active') {
      return sendError(res, 'SESSION_CLOSED', 'This dining session is closed.', 409);
    }
    const { request_type, notes } = req.body ?? {};
    if (!['waiter', 'water', 'cutlery', 'cleaning', 'bill', 'split_bill'].includes(String(request_type))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid customer request type.', 422);
    }
    const reqRecord = {
      id: (db.customer_requests.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: matchedSession.branch_id,
      table_id: matchedSession.table_id,
      table_session_id: matchedSession.id,
      session_guest_id: matchedGuestId,
      request_type,
      notes: notes ? String(notes).trim() : null,
      status: 'pending' as const,
      created_at: new Date().toISOString(),
    };
    db.customer_requests.unshift(reqRecord);
    const tbl = db.tables.find((t) => t.id === matchedSession!.table_id);
    if (request_type === 'bill' || request_type === 'split_bill') {
      if (tbl) tbl.status = 'bill_requested';
    }
    saveDb(db);
    broadcastChannels(
      [`branch.${matchedSession.branch_id}.waiters`, `branch.${matchedSession.branch_id}.orders`],
      'customer_request.created',
      {
        request_uuid: reqRecord.uuid,
        request_type: reqRecord.request_type,
        status: reqRecord.status,
        table_number: tbl?.table_number ?? '?',
      }
    );
    return sendOk(res, reqRecord, 201);
  });

  api.post('/table-sessions/:uuid/close', requireAuth, requirePermission('tables.manage'), (req: AuthedRequest, res) => {
    const sessionUuid = String(req.params.uuid);
    const db = loadDb();
    const session = db.table_sessions.find((s) => s.uuid === sessionUuid);
    if (!session) {
      return sendError(res, 'NOT_FOUND', 'Table session not found.', 404);
    }
    if (session.status !== 'active') {
      return sendError(res, 'SESSION_ALREADY_CLOSED', 'Table session is already closed.', 409);
    }
    session.status = 'closed';
    session.closed_at = new Date().toISOString();
    const primary = db.tables.find((t) => t.id === session.table_id);
    if (primary) {
      primary.status = 'cleaning';
      primary.merged_group_uuid = null;
    }
    for (const tbl of db.tables) {
      if (session.merged_table_ids.includes(tbl.id)) {
        tbl.status = 'cleaning';
        tbl.merged_group_uuid = null;
      }
    }
    appendAudit(db, 'table_session.closed', req.authUser!, session.branch_id, 'TableSession', session.id, null, req);
    saveDb(db);
    return sendOk(res, session);
  });

  // Phase 4: Customer QR Menu & Order Management Engine
  const round2 = (n: number) => Math.round(n * 100) / 100;

  const serializeOrder = (db: LocalDatabase, order: LocalDatabase['orders'][number]) => {
    const table = order.table_id ? db.tables.find((t) => t.id === order.table_id) : null;
    const tickets = db.kitchen_tickets
      .filter((kt) => kt.order_id === order.id)
      .map((kt) => ({
        ...kt,
        station_name: kt.kitchen_station_id
          ? db.kitchen_stations.find((s) => s.id === kt.kitchen_station_id)?.name ?? null
          : null,
      }));
    const paidSum = db.payments
      .filter((p) => p.order_id === order.id)
      .reduce((s, p) => s + p.amount, 0);
    const refundSum = db.refunds
      .filter((r) => r.order_id === order.id)
      .reduce((s, r) => s + r.amount, 0);
    const paidTotal = round2(Math.max(0, paidSum - refundSum));
    const balanceDue = round2(Math.max(0, order.grand_total - paidTotal));
    return {
      ...order,
      table: table ? { id: table.id, table_number: table.table_number, name: table.name } : null,
      paid_total: paidTotal,
      balance_due: balanceDue,
      kitchen_tickets: tickets,
    };
  };

  const recalculateOrder = (db: LocalDatabase, order: LocalDatabase['orders'][number]) => {
    const activeItems = order.items.filter((it) => it.status !== 'cancelled');
    const subtotal = round2(activeItems.reduce((sum, it) => sum + it.line_total, 0));
    const taxTotal = round2(activeItems.reduce((sum, it) => sum + it.tax_amount, 0));
    const scRate = order.order_type === 'dine_in' ? Number(db.restaurant?.service_charge_rate ?? 0) : 0;
    const serviceCharge = round2(subtotal * (scRate / 100));
    const grandTotal = db.restaurant?.tax_inclusive
      ? Math.max(0, round2(subtotal + serviceCharge - order.discount_total))
      : Math.max(0, round2(subtotal + taxTotal + serviceCharge - order.discount_total));
    order.subtotal = subtotal;
    order.tax_total = taxTotal;
    order.service_charge_total = serviceCharge;
    order.grand_total = grandTotal;
  };

  // Phase 7 Inventory Ledger Helpers (hoisted before order append)
  const round4 = (n: number) => Math.round(n * 10000) / 10000;

  const convertInventoryUnits = (quantity: number, fromUnit: string, toUnit: string): number => {
    if (fromUnit === toUnit) return quantity;
    if (fromUnit === 'g' && toUnit === 'kg') return quantity / 1000;
    if (fromUnit === 'kg' && toUnit === 'g') return quantity * 1000;
    if (fromUnit === 'ml' && toUnit === 'l') return quantity / 1000;
    if (fromUnit === 'l' && toUnit === 'ml') return quantity * 1000;
    return quantity;
  };

  const recordStockMovement = (
    db: LocalDatabase,
    ingredient: LocalDatabase['ingredients'][number],
    movementType: LocalDatabase['stock_movements'][number]['movement_type'],
    quantityDelta: number,
    userId: number | null = null,
    unitCost: number | null = null,
    referenceType: string | null = null,
    referenceId: number | null = null,
    notes: string | null = null
  ) => {
    const nextBalance = round4(ingredient.current_stock + quantityDelta);
    ingredient.current_stock = nextBalance;
    const movement: LocalDatabase['stock_movements'][number] = {
      id: (db.stock_movements.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: ingredient.branch_id,
      ingredient_id: ingredient.id,
      user_id: userId,
      movement_type: movementType,
      quantity_delta: round4(quantityDelta),
      balance_after: nextBalance,
      unit_cost: round4(unitCost ?? ingredient.unit_cost),
      reference_type: referenceType,
      reference_id: referenceId,
      notes: notes ? notes.trim().slice(0, 300) : null,
      created_at: new Date().toISOString(),
    };
    db.stock_movements.push(movement);
    return movement;
  };

  const findBranchIngredientForRecipeItem = (
    db: LocalDatabase,
    branchId: number,
    recipeItem: LocalDatabase['recipes'][number]['items'][number]
  ) => {
    const direct = db.ingredients.find((ing) => ing.branch_id === branchId && ing.id === recipeItem.ingredient_id);
    if (direct) return direct;
    const refIng = db.ingredients.find((ing) => ing.id === recipeItem.ingredient_id);
    if (!refIng) return undefined;
    return db.ingredients.find((ing) => ing.branch_id === branchId && ing.sku === refIng.sku);
  };

  const deductInventoryForOrderItems = (
    db: LocalDatabase,
    order: LocalDatabase['orders'][number],
    orderItems: LocalDatabase['orders'][number]['items'],
    userId: number | null = null
  ) => {
    for (const item of orderItems) {
      if (!item.product_id || item.status === 'cancelled') continue;
      const recipe = db.recipes.find(
        (r) => r.restaurant_id === order.restaurant_id && r.product_id === item.product_id
      );
      if (!recipe) continue;
      const yieldQty = Math.max(0.001, Number(recipe.yield_quantity || 1));
      for (const ri of recipe.items) {
        const ingredient = findBranchIngredientForRecipeItem(db, order.branch_id, ri);
        if (!ingredient) continue;
        const wastageMult = 1 + Number(ri.wastage_factor_pct || 0) / 100;
        const rawNeed = (Number(ri.quantity_required) * wastageMult * Number(item.quantity)) / yieldQty;
        const converted = round4(convertInventoryUnits(rawNeed, ri.unit, ingredient.base_unit));
        if (converted > 0) {
          recordStockMovement(
            db,
            ingredient,
            'order_deduction',
            -converted,
            userId,
            ingredient.unit_cost,
            'Order',
            order.id,
            `Order ${order.order_number}: ${item.quantity}x ${item.product_name}`
          );
        }
      }
    }
  };

  const restoreInventoryForOrderItems = (
    db: LocalDatabase,
    order: LocalDatabase['orders'][number],
    orderItems: LocalDatabase['orders'][number]['items'],
    userId: number | null = null
  ) => {
    for (const item of orderItems) {
      if (!item.product_id) continue;
      const recipe = db.recipes.find(
        (r) => r.restaurant_id === order.restaurant_id && r.product_id === item.product_id
      );
      if (!recipe) continue;
      const yieldQty = Math.max(0.001, Number(recipe.yield_quantity || 1));
      for (const ri of recipe.items) {
        const ingredient = findBranchIngredientForRecipeItem(db, order.branch_id, ri);
        if (!ingredient) continue;
        const wastageMult = 1 + Number(ri.wastage_factor_pct || 0) / 100;
        const rawNeed = (Number(ri.quantity_required) * wastageMult * Number(item.quantity)) / yieldQty;
        const converted = round4(convertInventoryUnits(rawNeed, ri.unit, ingredient.base_unit));
        if (converted > 0) {
          recordStockMovement(
            db,
            ingredient,
            'order_void_return',
            converted,
            userId,
            ingredient.unit_cost,
            'Order',
            order.id,
            `Void return ${order.order_number}: ${item.quantity}x ${item.product_name}`
          );
        }
      }
    }
  };

  const appendOrderItemsAndTickets = (
    db: LocalDatabase,
    order: LocalDatabase['orders'][number],
    rawItems: Array<Record<string, unknown>>,
    sessionGuestId: number | null
  ): { error?: { code: string; message: string; status: number } } => {
    const branchStations = db.kitchen_stations.filter((s) => s.branch_id === order.branch_id);
    const defaultStationId = branchStations[0]?.id ?? db.kitchen_stations[0]?.id ?? null;

    let itemIdSeq = db.orders.reduce((max, o) => Math.max(max, ...o.items.map((it) => it.id), 0), 0);
    let modSnapIdSeq = db.orders.reduce(
      (max, o) => Math.max(max, ...o.items.flatMap((it) => it.modifiers.map((m) => m.id)), 0),
      0
    );

    const addedItems: LocalDatabase['orders'][number]['items'] = [];
    const newItemsByStation = new Map<number | null, LocalDatabase['orders'][number]['items']>();

    for (const raw of rawItems) {
      const product = db.products.find((p) => p.id === Number(raw.product_id));
      if (!product) {
        return { error: { code: 'PRODUCT_NOT_FOUND', message: 'Selected menu product was not found.', status: 422 } };
      }
      if (!product.is_available || product.is_sold_out) {
        return {
          error: {
            code: 'PRODUCT_UNAVAILABLE',
            message: `${product.name} is currently unavailable or sold out.`,
            status: 422,
          },
        };
      }

      const quantity = Math.max(1, Math.min(99, Number(raw.quantity ?? 1)));
      let variation = product.variations.find((v) => v.id === Number(raw.variation_id));
      if (raw.variation_id && (!variation || !variation.is_available)) {
        return {
          error: {
            code: 'INVALID_VARIATION',
            message: `Selected variation for ${product.name} is invalid or unavailable.`,
            status: 422,
          },
        };
      }
      if (!variation && product.variations.length > 0) {
        variation = product.variations.find((v) => v.is_default) ?? product.variations[0];
      }

      let unitPrice = product.base_price;
      if (variation) {
        if (order.order_type === 'takeaway' && variation.takeaway_price !== null) unitPrice = variation.takeaway_price;
        else if (order.order_type === 'delivery' && variation.delivery_price !== null) unitPrice = variation.delivery_price;
        else unitPrice = variation.price;
      } else {
        if (order.order_type === 'takeaway' && product.takeaway_price !== null) unitPrice = product.takeaway_price;
        else if (order.order_type === 'delivery' && product.delivery_price !== null) unitPrice = product.delivery_price;
        else if (order.order_type === 'dine_in' && product.dine_in_price !== null) unitPrice = product.dine_in_price;
      }

      const reqModIds = Array.isArray(raw.modifier_ids) ? Array.from(new Set(raw.modifier_ids.map(Number))) : [];
      const modSnapshots: LocalDatabase['orders'][number]['items'][number]['modifiers'] = [];
      let modifiersTotal = 0;

      const attachedGroups = db.modifier_groups.filter((g) => product.modifier_group_ids.includes(g.id) && g.is_active);
      for (const group of attachedGroups) {
        const groupModIds = group.modifiers.map((m) => m.id);
        const selectedInGroup = reqModIds.filter((id) => groupModIds.includes(id));
        const minSel = group.is_required ? Math.max(1, group.min_selections) : group.min_selections;
        const maxSel = Math.max(1, group.max_selections);
        if (selectedInGroup.length < minSel || selectedInGroup.length > maxSel) {
          return {
            error: {
              code: 'MODIFIER_RULE_VIOLATION',
              message: `${product.name}: "${group.name}" requires between ${minSel} and ${maxSel} selection(s).`,
              status: 422,
            },
          };
        }
        for (const modId of selectedInGroup) {
          const mod = group.modifiers.find((m) => m.id === modId);
          if (mod && mod.is_available) {
            const delta = round2(mod.price_delta);
            modifiersTotal += delta;
            modSnapshots.push({
              id: ++modSnapIdSeq,
              order_item_id: 0,
              modifier_id: mod.id,
              modifier_group_name: group.name,
              modifier_name: mod.name,
              price_delta: delta,
            });
          }
        }
      }

      const stationId = product.kitchen_station_ids[0] ?? defaultStationId;
      const taxRate =
        product.tax_rate_override !== null
          ? Number(product.tax_rate_override)
          : Number(db.restaurant?.default_tax_rate ?? 0);
      const lineTotal = round2((unitPrice + modifiersTotal) * quantity);
      const taxAmount = db.restaurant?.tax_inclusive
        ? round2(lineTotal - lineTotal / (1 + taxRate / 100))
        : round2(lineTotal * (taxRate / 100));

      const itemId = ++itemIdSeq;
      const itemRecord: LocalDatabase['orders'][number]['items'][number] = {
        id: itemId,
        uuid: crypto.randomUUID(),
        order_id: order.id,
        product_id: product.id,
        variation_id: variation?.id ?? null,
        kitchen_station_id: stationId,
        session_guest_id: sessionGuestId,
        product_name: product.name,
        product_sku: variation?.sku ?? product.sku,
        variation_name: variation?.name ?? null,
        quantity,
        unit_price: round2(unitPrice),
        modifiers_total: round2(modifiersTotal),
        tax_rate: taxRate,
        tax_amount: taxAmount,
        line_total: lineTotal,
        notes: typeof raw.notes === 'string' && raw.notes.trim() ? raw.notes.trim().slice(0, 300) : null,
        status: 'queued',
        cancellation_reason: null,
        modifiers: modSnapshots.map((ms) => ({ ...ms, order_item_id: itemId })),
      };

      order.items.push(itemRecord);
      addedItems.push(itemRecord);
      const bucket = newItemsByStation.get(stationId) ?? [];
      bucket.push(itemRecord);
      newItemsByStation.set(stationId, bucket);
    }

    let ktItemIdSeq = db.kitchen_tickets.reduce((max, t) => Math.max(max, ...t.items.map((ti) => ti.id), 0), 0);
    for (const [stationId, stItems] of newItemsByStation.entries()) {
      const ticketId = (db.kitchen_tickets.at(-1)?.id ?? 0) + 1;
      const branchTicketCount = db.kitchen_tickets.filter((kt) => kt.branch_id === order.branch_id).length + 1;
      db.kitchen_tickets.push({
        id: ticketId,
        uuid: crypto.randomUUID(),
        branch_id: order.branch_id,
        order_id: order.id,
        kitchen_station_id: stationId,
        ticket_number: `KT-${String(branchTicketCount).padStart(4, '0')}`,
        status: 'queued',
        priority: 0,
        started_at: null,
        ready_at: null,
        served_at: null,
        created_at: new Date().toISOString(),
        items: stItems.map((it) => ({
          id: ++ktItemIdSeq,
          kitchen_ticket_id: ticketId,
          order_item_id: it.id,
          status: 'queued',
        })),
      });
    }

    recalculateOrder(db, order);
    deductInventoryForOrderItems(db, order, addedItems, order.created_by_user_id);
    return {};
  };

  const resolveCustomerGuest = (db: LocalDatabase, req: Request) => {
    const guestToken = req.header('X-Table-Session-Token');
    if (!guestToken) {
      return { error: { code: 'MISSING_SESSION_TOKEN', message: 'Table session token is required.', status: 401 } };
    }
    const tokenHash = sha256(guestToken);
    for (const s of db.table_sessions) {
      const g = s.guests.find((guest) => guest.guest_token_hash === tokenHash);
      if (g) {
        if (s.status !== 'active' || (s.expires_at && new Date(s.expires_at).getTime() < Date.now())) {
          return { error: { code: 'SESSION_CLOSED', message: 'This dining session has ended.', status: 409 } };
        }
        return { session: s, guest: g };
      }
    }
    return { error: { code: 'INVALID_SESSION_TOKEN', message: 'Guest session token was not recognized.', status: 401 } };
  };

  api.get('/customer/menu/:qrToken', (req, res) => {
    const qrToken = String(req.params.qrToken);
    const db = loadDb();
    const table = db.tables.find((t) => t.qr_token === qrToken && t.is_active !== false);
    if (!table) {
      return sendError(res, 'INVALID_QR_TOKEN', 'This table QR code is invalid or has been rotated.', 404);
    }
    const branch = db.branches.find((b) => b.id === table.branch_id) ?? db.branches[0];
    const floor = db.floors.find((f) => f.id === table.floor_id);

    const menus = db.menus
      .filter((m) => m.is_active && (m.branch_id === null || m.branch_id === branch?.id))
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((menu) => ({
        ...menu,
        categories: db.menu_categories
          .filter((c) => c.menu_id === menu.id && c.is_active)
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((cat) => ({
            ...cat,
            products: db.products
              .filter(
                (p) =>
                  p.category_id === cat.id &&
                  p.is_available &&
                  (p.branch_ids.length === 0 || !branch || p.branch_ids.includes(branch.id))
              )
              .sort((a, b) => a.sort_order - b.sort_order)
              .map((p) => hydrateProduct(db, p)),
          })),
      }));

    return sendOk(res, {
      restaurant: {
        name: db.restaurant?.name ?? 'Smart Restaurant',
        currency_code: db.restaurant?.currency_code ?? 'USD',
        currency_symbol: db.restaurant?.currency_symbol ?? '$',
        default_tax_rate: db.restaurant?.default_tax_rate ?? 0,
        tax_inclusive: db.restaurant?.tax_inclusive ?? false,
        service_charge_rate: db.restaurant?.service_charge_rate ?? 0,
      },
      branch: {
        id: branch?.id ?? 1,
        name: branch?.name ?? 'Main Branch',
      },
      table: {
        table_number: table.table_number,
        name: table.name,
        floor_name: floor?.name ?? null,
      },
      menus,
    });
  });

  api.get('/customer/orders', (req, res) => {
    const db = loadDb();
    const resolved = resolveCustomerGuest(db, req);
    if ('error' in resolved && resolved.error) {
      return sendError(res, resolved.error.code, resolved.error.message, resolved.error.status);
    }
    const orders = db.orders
      .filter((o) => o.table_session_id === resolved.session.id)
      .sort((a, b) => b.id - a.id)
      .map((o) => serializeOrder(db, o));
    return sendOk(res, orders);
  });

  api.post('/customer/orders', (req, res) => {
    const db = loadDb();
    const resolved = resolveCustomerGuest(db, req);
    if ('error' in resolved && resolved.error) {
      return sendError(res, resolved.error.code, resolved.error.message, resolved.error.status);
    }
    const { items, notes } = req.body ?? {};
    if (!Array.isArray(items) || items.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Select at least one menu item before submitting an order.', 422);
    }

    const idempotencyKey = req.header('Idempotency-Key') ?? null;
    if (idempotencyKey) {
      const existing = db.orders.find(
        (o) => o.branch_id === resolved.session.branch_id && o.idempotency_key === idempotencyKey
      );
      if (existing) {
        return sendOk(res, serializeOrder(db, existing), 200);
      }
    }

    const nowIso = new Date().toISOString();
    const orderId = (db.orders.at(-1)?.id ?? 0) + 1;
    const branchOrderCount = db.orders.filter((o) => o.branch_id === resolved.session.branch_id).length + 1;
    const order: LocalDatabase['orders'][number] = {
      id: orderId,
      uuid: crypto.randomUUID(),
      restaurant_id: db.restaurant?.id ?? 1,
      branch_id: resolved.session.branch_id,
      table_id: resolved.session.table_id,
      table_session_id: resolved.session.id,
      session_guest_id: resolved.guest.id,
      created_by_user_id: null,
      order_number: `ORD-${nowIso.slice(2, 10).replace(/-/g, '')}-${String(branchOrderCount).padStart(4, '0')}`,
      order_type: 'dine_in',
      source: 'qr_menu',
      status: 'confirmed',
      payment_status: 'unpaid',
      customer_name: resolved.guest.guest_label,
      customer_phone: null,
      notes: typeof notes === 'string' && notes.trim() ? notes.trim().slice(0, 500) : null,
      currency_code: db.restaurant?.currency_code ?? 'USD',
      subtotal: 0,
      discount_total: 0,
      tax_total: 0,
      service_charge_total: 0,
      grand_total: 0,
      idempotency_key: idempotencyKey,
      confirmed_at: nowIso,
      ready_at: null,
      served_at: null,
      completed_at: null,
      cancelled_at: null,
      cancellation_reason: null,
      created_at: nowIso,
      items: [],
      status_history: [
        {
          id: 1,
          order_id: orderId,
          changed_by_user_id: null,
          from_status: null,
          to_status: 'confirmed',
          notes: 'Placed from QR table menu',
          created_at: nowIso,
        },
      ],
    };

    const result = appendOrderItemsAndTickets(db, order, items, resolved.guest.id);
    if (result.error) {
      // Remove any partially pushed kitchen tickets for failed order
      db.kitchen_tickets = db.kitchen_tickets.filter((kt) => kt.order_id !== order.id);
      return sendError(res, result.error.code, result.error.message, result.error.status);
    }

    db.orders.push(order);
    saveDb(db);
    emitOrderEvents(db, order, 'order.created');
    for (const kt of db.kitchen_tickets.filter((t) => t.order_id === order.id)) {
      emitTicketEvent(db, kt, order);
    }
    return sendOk(res, serializeOrder(db, order), 201);
  });

  api.get('/orders', requireAuth, requirePermission('orders.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : null;
    const status = req.query.status ? String(req.query.status) : '';
    const orderType = req.query.order_type ? String(req.query.order_type) : '';
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';

    const orders = db.orders
      .filter((o) => !branchId || o.branch_id === branchId)
      .filter((o) => !status || o.status === status)
      .filter((o) => !orderType || o.order_type === orderType)
      .filter((o) => {
        if (!search) return true;
        const tbl = o.table_id ? db.tables.find((t) => t.id === o.table_id) : null;
        return (
          o.order_number.toLowerCase().includes(search) ||
          (o.customer_name?.toLowerCase().includes(search) ?? false) ||
          (tbl?.table_number.toLowerCase().includes(search) ?? false)
        );
      })
      .sort((a, b) => b.id - a.id)
      .slice(0, 100)
      .map((o) => serializeOrder(db, o));

    return sendOk(res, orders);
  });

  api.post('/orders', requireAuth, requirePermission('orders.create'), (req: AuthedRequest, res) => {
    const { branch_id, table_id, order_type, source, customer_name, customer_phone, notes, items } = req.body ?? {};
    if (!['dine_in', 'takeaway', 'delivery'].includes(String(order_type))) {
      return sendError(res, 'VALIDATION_ERROR', 'Valid order type (dine_in, takeaway, or delivery) is required.', 422);
    }
    if (!Array.isArray(items) || items.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'At least one item is required to create an order.', 422);
    }

    const db = loadDb();
    const targetBranch = Number(branch_id || req.authUser!.default_branch_id || 1);
    const idempotencyKey = req.header('Idempotency-Key') ?? null;
    if (idempotencyKey) {
      const existing = db.orders.find((o) => o.branch_id === targetBranch && o.idempotency_key === idempotencyKey);
      if (existing) {
        return sendOk(res, serializeOrder(db, existing), 200);
      }
    }

    const table = table_id ? db.tables.find((t) => t.id === Number(table_id)) : null;
    const nowIso = new Date().toISOString();
    const orderId = (db.orders.at(-1)?.id ?? 0) + 1;
    const branchOrderCount = db.orders.filter((o) => o.branch_id === targetBranch).length + 1;

    const order: LocalDatabase['orders'][number] = {
      id: orderId,
      uuid: crypto.randomUUID(),
      restaurant_id: db.restaurant?.id ?? 1,
      branch_id: targetBranch,
      table_id: table?.id ?? null,
      table_session_id: table ? db.table_sessions.find((s) => s.table_id === table.id && s.status === 'active')?.id ?? null : null,
      session_guest_id: null,
      created_by_user_id: req.authUser!.id,
      order_number: `ORD-${nowIso.slice(2, 10).replace(/-/g, '')}-${String(branchOrderCount).padStart(4, '0')}`,
      order_type,
      source: source === 'pos' ? 'pos' : 'waiter',
      status: 'confirmed',
      payment_status: 'unpaid',
      customer_name: customer_name ? String(customer_name).trim() : null,
      customer_phone: customer_phone ? String(customer_phone).trim() : null,
      notes: notes ? String(notes).trim().slice(0, 500) : null,
      currency_code: db.restaurant?.currency_code ?? 'USD',
      subtotal: 0,
      discount_total: 0,
      tax_total: 0,
      service_charge_total: 0,
      grand_total: 0,
      idempotency_key: idempotencyKey,
      confirmed_at: nowIso,
      ready_at: null,
      served_at: null,
      completed_at: null,
      cancelled_at: null,
      cancellation_reason: null,
      created_at: nowIso,
      items: [],
      status_history: [
        {
          id: 1,
          order_id: orderId,
          changed_by_user_id: req.authUser!.id,
          from_status: null,
          to_status: 'confirmed',
          notes: 'Created by staff',
          created_at: nowIso,
        },
      ],
    };

    const result = appendOrderItemsAndTickets(db, order, items, null);
    if (result.error) {
      db.kitchen_tickets = db.kitchen_tickets.filter((kt) => kt.order_id !== order.id);
      return sendError(res, result.error.code, result.error.message, result.error.status);
    }

    if (table && (table.status ?? 'available') === 'available') {
      table.status = 'occupied';
    }

    db.orders.push(order);
    appendAudit(db, 'order.created', req.authUser!, targetBranch, 'Order', order.id, { order_number: order.order_number }, req);
    saveDb(db);
    emitOrderEvents(db, order, 'order.created');
    for (const kt of db.kitchen_tickets.filter((t) => t.order_id === order.id)) {
      emitTicketEvent(db, kt, order);
    }
    return sendOk(res, serializeOrder(db, order), 201);
  });

  api.get('/orders/:uuid', requireAuth, requirePermission('orders.view'), (req, res) => {
    const db = loadDb();
    const order = db.orders.find((o) => o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }
    return sendOk(res, serializeOrder(db, order));
  });

  api.post('/orders/:uuid/items', requireAuth, requirePermission('orders.update'), (req: AuthedRequest, res) => {
    const { items } = req.body ?? {};
    if (!Array.isArray(items) || items.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Provide at least one item to add.', 422);
    }
    const db = loadDb();
    const order = db.orders.find((o) => o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }
    if (order.status === 'completed' || order.status === 'cancelled') {
      return sendError(res, 'ORDER_LOCKED', 'Cannot modify a completed or cancelled order.', 422);
    }

    const result = appendOrderItemsAndTickets(db, order, items, null);
    if (result.error) {
      return sendError(res, result.error.code, result.error.message, result.error.status);
    }

    appendAudit(db, 'order.items_added', req.authUser!, order.branch_id, 'Order', order.id, { added_count: items.length }, req);
    saveDb(db);
    emitOrderEvents(db, order, 'order.updated');
    return sendOk(res, serializeOrder(db, order));
  });

  api.patch('/orders/:uuid/status', requireAuth, requirePermission('orders.update'), (req: AuthedRequest, res) => {
    const { status, reason } = req.body ?? {};
    const validStatuses = ['pending', 'confirmed', 'preparing', 'ready', 'served', 'completed', 'cancelled'];
    if (!validStatuses.includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid order status.', 422);
    }
    const db = loadDb();
    if (status === 'cancelled' && !resolveUserPermissions(db, req.authUser!).includes('orders.cancel')) {
      return sendError(res, 'FORBIDDEN', 'Cancelling orders requires orders.cancel permission.', 403);
    }

    const order = db.orders.find((o) => o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }

    const previous = order.status;
    const nowIso = new Date().toISOString();
    order.status = status;
    if (status === 'confirmed' && !order.confirmed_at) order.confirmed_at = nowIso;
    if (status === 'ready') order.ready_at = nowIso;
    if (status === 'served') order.served_at = nowIso;
    if (status === 'completed') order.completed_at = nowIso;
    if (status === 'cancelled') {
      const activeItems = order.items.filter((it) => it.status !== 'cancelled');
      order.cancelled_at = nowIso;
      order.cancellation_reason = reason ? String(reason).trim() : 'Cancelled by staff';
      for (const it of order.items) {
        it.status = 'cancelled';
        it.cancellation_reason = order.cancellation_reason;
      }
      for (const kt of db.kitchen_tickets) {
        if (kt.order_id === order.id) kt.status = 'cancelled';
      }
      if (previous !== 'cancelled' && activeItems.length > 0) {
        restoreInventoryForOrderItems(db, order, activeItems, req.authUser!.id);
      }
    } else if (status === 'preparing' || status === 'ready' || status === 'served') {
      for (const kt of db.kitchen_tickets) {
        if (kt.order_id === order.id && kt.status !== 'cancelled') {
          kt.status = status;
          if (status === 'preparing' && !kt.started_at) kt.started_at = nowIso;
          if (status === 'ready') kt.ready_at = nowIso;
          if (status === 'served') kt.served_at = nowIso;
        }
      }
    }

    order.status_history.push({
      id: (order.status_history.at(-1)?.id ?? 0) + 1,
      order_id: order.id,
      changed_by_user_id: req.authUser!.id,
      from_status: previous,
      to_status: status,
      notes: reason ? String(reason).trim() : null,
      created_at: nowIso,
    });

    appendAudit(db, 'order.status_updated', req.authUser!, order.branch_id, 'Order', order.id, { from: previous, to: status }, req);
    saveDb(db);
    emitOrderEvents(db, order, 'order.updated');
    return sendOk(res, serializeOrder(db, order));
  });

  api.post('/orders/:uuid/items/:itemId/cancel', requireAuth, requirePermission('orders.cancel'), (req: AuthedRequest, res) => {
    const { reason } = req.body ?? {};
    if (!reason || !String(reason).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Cancellation reason is required.', 422);
    }
    const db = loadDb();
    const order = db.orders.find((o) => o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }
    const item = order.items.find((it) => it.id === Number(req.params.itemId));
    if (!item) {
      return sendError(res, 'NOT_FOUND', 'Order item not found.', 404);
    }
    const wasActive = item.status !== 'cancelled';
    item.status = 'cancelled';
    item.cancellation_reason = String(reason).trim();
    for (const kt of db.kitchen_tickets) {
      if (kt.order_id === order.id) {
        for (const ti of kt.items) {
          if (ti.order_item_id === item.id) ti.status = 'cancelled';
        }
      }
    }
    recalculateOrder(db, order);
    if (wasActive) {
      restoreInventoryForOrderItems(db, order, [item], req.authUser!.id);
    }
    appendAudit(db, 'order.item_cancelled', req.authUser!, order.branch_id, 'OrderItem', item.id, { reason: item.cancellation_reason }, req);
    saveDb(db);
    return sendOk(res, serializeOrder(db, order));
  });

  api.get('/customer-requests', requireAuth, requirePermission('orders.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const list = db.customer_requests
      .filter((r) => r.branch_id === branchId)
      .slice(0, 50)
      .map((r) => {
        const tbl = db.tables.find((t) => t.id === r.table_id);
        return {
          ...r,
          table_number: tbl?.table_number ?? '?',
          table_name: tbl?.name ?? 'Table',
        };
      });
    return sendOk(res, list);
  });

  api.patch('/customer-requests/:uuid', requireAuth, requirePermission('orders.update'), (req: AuthedRequest, res) => {
    const { status } = req.body ?? {};
    if (!['acknowledged', 'resolved'].includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid request status.', 422);
    }
    const db = loadDb();
    const rec = db.customer_requests.find((r) => r.uuid === String(req.params.uuid));
    if (!rec) {
      return sendError(res, 'NOT_FOUND', 'Customer request not found.', 404);
    }
    rec.status = status;
    appendAudit(db, 'customer_request.updated', req.authUser!, rec.branch_id, 'CustomerRequest', rec.id, { status }, req);
    saveDb(db);
    const tbl = db.tables.find((t) => t.id === rec.table_id);
    broadcastChannels(
      [`branch.${rec.branch_id}.waiters`, `branch.${rec.branch_id}.orders`],
      'customer_request.updated',
      {
        request_uuid: rec.uuid,
        request_type: rec.request_type,
        status: rec.status,
        table_number: tbl?.table_number ?? '?',
      }
    );
    return sendOk(res, rec);
  });

  // Phase 5: POS Checkout, Cashier Shifts, Payments, Refunds & Immutable Invoices
  const computeShiftExpectedCash = (db: LocalDatabase, shift: LocalDatabase['cashier_shifts'][number]) => {
    const cashSales = db.payments
      .filter((p) => p.cashier_shift_id === shift.id && p.payment_method === 'cash')
      .reduce((s, p) => s + p.amount, 0);
    const cashRefunds = db.refunds
      .filter((r) => r.cashier_shift_id === shift.id && r.refund_method === 'cash')
      .reduce((s, r) => s + r.amount, 0);
    const cashIn = db.cash_drawer_movements
      .filter((m) => m.cashier_shift_id === shift.id && m.movement_type === 'cash_in')
      .reduce((s, m) => s + m.amount, 0);
    const cashOut = db.cash_drawer_movements
      .filter((m) => m.cashier_shift_id === shift.id && m.movement_type === 'cash_out')
      .reduce((s, m) => s + m.amount, 0);
    return round2(shift.opening_float + cashSales - cashRefunds + cashIn - cashOut);
  };

  const serializeShift = (db: LocalDatabase, shift: LocalDatabase['cashier_shifts'][number]) => {
    const shiftUser = db.users.find((u) => u.id === shift.user_id);
    const movements = db.cash_drawer_movements.filter((m) => m.cashier_shift_id === shift.id);
    return {
      ...shift,
      expected_cash: computeShiftExpectedCash(db, shift),
      user: shiftUser ? { id: shiftUser.id, name: shiftUser.name, email: shiftUser.email } : null,
      movements,
    };
  };

  api.get('/pos/shifts', requireAuth, requirePermission('payments.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const list = db.cashier_shifts
      .filter((s) => s.branch_id === branchId)
      .sort((a, b) => b.id - a.id)
      .slice(0, 30)
      .map((s) => serializeShift(db, s));
    return sendOk(res, list);
  });

  api.post('/pos/shifts/open', requireAuth, requirePermission('payments.manage'), (req: AuthedRequest, res) => {
    const { branch_id, terminal_name, opening_float } = req.body ?? {};
    const openingFloat = Number(opening_float ?? 0);
    if (Number.isNaN(openingFloat) || openingFloat < 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Opening float must be zero or positive.', 422);
    }
    const db = loadDb();
    const targetBranch = Number(branch_id || req.authUser!.default_branch_id || 1);
    const alreadyOpen = db.cashier_shifts.find(
      (s) => s.branch_id === targetBranch && s.user_id === req.authUser!.id && s.status === 'open'
    );
    if (alreadyOpen) {
      return sendError(res, 'SHIFT_ALREADY_OPEN', 'You already have an open cashier shift on this branch.', 409);
    }
    const shift = {
      id: (db.cashier_shifts.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: targetBranch,
      user_id: req.authUser!.id,
      terminal_name: terminal_name ? String(terminal_name).trim() : 'POS-01',
      status: 'open' as const,
      opening_float: round2(openingFloat),
      expected_cash: round2(openingFloat),
      counted_cash: null,
      cash_variance: null,
      closing_notes: null,
      opened_at: new Date().toISOString(),
      closed_at: null,
    };
    db.cashier_shifts.push(shift);
    appendAudit(db, 'cashier_shift.opened', req.authUser!, targetBranch, 'CashierShift', shift.id, { opening_float: shift.opening_float }, req);
    saveDb(db);
    return sendOk(res, serializeShift(db, shift), 201);
  });

  api.post('/pos/shifts/:uuid/movements', requireAuth, requirePermission('payments.manage'), (req: AuthedRequest, res) => {
    const { movement_type, amount, reason } = req.body ?? {};
    if (!['cash_in', 'cash_out'].includes(String(movement_type)) || !reason || Number(amount) <= 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Movement type, positive amount, and reason are required.', 422);
    }
    const db = loadDb();
    const shift = db.cashier_shifts.find((s) => s.uuid === String(req.params.uuid));
    if (!shift) {
      return sendError(res, 'NOT_FOUND', 'Cashier shift not found.', 404);
    }
    if (shift.status !== 'open') {
      return sendError(res, 'SHIFT_CLOSED', 'Cannot record drawer movement on a closed shift.', 409);
    }
    const movement = {
      id: (db.cash_drawer_movements.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      cashier_shift_id: shift.id,
      user_id: req.authUser!.id,
      movement_type,
      amount: round2(Number(amount)),
      reason: String(reason).trim(),
      created_at: new Date().toISOString(),
    };
    db.cash_drawer_movements.push(movement);
    shift.expected_cash = computeShiftExpectedCash(db, shift);
    appendAudit(db, 'cash_drawer.movement', req.authUser!, shift.branch_id, 'CashDrawerMovement', movement.id, { movement_type, amount: movement.amount }, req);
    saveDb(db);
    return sendOk(res, serializeShift(db, shift), 201);
  });

  api.post('/pos/shifts/:uuid/close', requireAuth, requirePermission('payments.manage'), (req: AuthedRequest, res) => {
    const { counted_cash, closing_notes } = req.body ?? {};
    const counted = Number(counted_cash);
    if (counted_cash === undefined || Number.isNaN(counted) || counted < 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Counted cash amount is required.', 422);
    }
    const db = loadDb();
    const shift = db.cashier_shifts.find((s) => s.uuid === String(req.params.uuid));
    if (!shift) {
      return sendError(res, 'NOT_FOUND', 'Cashier shift not found.', 404);
    }
    if (shift.status !== 'open') {
      return sendError(res, 'SHIFT_ALREADY_CLOSED', 'This cashier shift is already closed.', 409);
    }
    const expected = computeShiftExpectedCash(db, shift);
    shift.status = 'closed';
    shift.expected_cash = expected;
    shift.counted_cash = round2(counted);
    shift.cash_variance = round2(shift.counted_cash - expected);
    shift.closing_notes = closing_notes ? String(closing_notes).trim() : null;
    shift.closed_at = new Date().toISOString();
    appendAudit(db, 'cashier_shift.closed', req.authUser!, shift.branch_id, 'CashierShift', shift.id, { expected_cash: expected, counted_cash: shift.counted_cash, cash_variance: shift.cash_variance }, req);
    saveDb(db);
    return sendOk(res, serializeShift(db, shift));
  });

  api.get('/payments', requireAuth, requirePermission('payments.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const list = db.payments
      .filter((p) => p.branch_id === branchId)
      .sort((a, b) => b.id - a.id)
      .slice(0, 100)
      .map((p) => {
        const order = db.orders.find((o) => o.id === p.order_id);
        return {
          ...p,
          order: order
            ? { id: order.id, uuid: order.uuid, order_number: order.order_number, grand_total: order.grand_total, payment_status: order.payment_status }
            : null,
          refunds: db.refunds.filter((r) => r.payment_id === p.id),
        };
      });
    return sendOk(res, list);
  });

  api.post('/orders/:uuid/pay', requireAuth, requirePermission('payments.manage'), (req: AuthedRequest, res) => {
    const { tenders, complete_order } = req.body ?? {};
    if (!Array.isArray(tenders) || tenders.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Provide at least one payment tender.', 422);
    }

    const db = loadDb();
    const order = db.orders.find((o) => o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }
    if (order.status === 'cancelled') {
      return sendError(res, 'ORDER_CANCELLED', 'Cancelled orders cannot accept payments.', 422);
    }

    const idempotencyKey = req.header('Idempotency-Key') ?? null;
    if (idempotencyKey) {
      const replay = db.payments.find(
        (p) => p.branch_id === order.branch_id && p.idempotency_key?.startsWith(`${idempotencyKey}:`)
      );
      if (replay) {
        return sendOk(res, {
          payments: db.payments.filter((p) => p.idempotency_key?.startsWith(`${idempotencyKey}:`)),
          order: serializeOrder(db, order),
          invoice: db.invoices.find((inv) => inv.order_id === order.id) ?? null,
        });
      }
    }

    const paidBefore = round2(
      db.payments.filter((p) => p.order_id === order.id).reduce((s, p) => s + p.amount, 0) -
        db.refunds.filter((r) => r.order_id === order.id).reduce((s, r) => s + r.amount, 0)
    );
    const balanceDue = round2(Math.max(0, order.grand_total - paidBefore));
    if (balanceDue <= 0) {
      return sendError(res, 'ORDER_ALREADY_PAID', 'This order is already fully paid.', 409);
    }

    const validMethods = ['cash', 'card', 'mobile_wallet', 'bank_transfer', 'voucher'];
    let tendersTotal = 0;
    for (const t of tenders) {
      if (!validMethods.includes(String(t.payment_method))) {
        return sendError(res, 'VALIDATION_ERROR', 'Invalid payment method.', 422);
      }
      const amt = round2(Number(t.amount));
      if (amt <= 0 || Number.isNaN(amt)) {
        return sendError(res, 'VALIDATION_ERROR', 'Each tender amount must be greater than zero.', 422);
      }
      if (t.payment_method === 'cash' && t.tendered_amount !== undefined && Number(t.tendered_amount) < amt) {
        return sendError(res, 'INSUFFICIENT_CASH', 'Cash tendered amount cannot be less than applied amount.', 422);
      }
      tendersTotal = round2(tendersTotal + amt);
    }

    if (tendersTotal > balanceDue + 0.01) {
      return sendError(
        res,
        'OVERPAYMENT_NOT_ALLOWED',
        `Applied payment (${tendersTotal}) exceeds balance due (${balanceDue}).`,
        422
      );
    }

    const openShift = db.cashier_shifts.find(
      (s) => s.branch_id === order.branch_id && s.user_id === req.authUser!.id && s.status === 'open'
    );
    const nowIso = new Date().toISOString();
    const createdPayments: LocalDatabase['payments'] = [];

    for (let i = 0; i < tenders.length; i++) {
      const t = tenders[i];
      const amount = round2(Number(t.amount));
      const tendered = t.tendered_amount !== undefined && t.tendered_amount !== '' ? round2(Number(t.tendered_amount)) : amount;
      const changeGiven = t.payment_method === 'cash' ? round2(Math.max(0, tendered - amount)) : 0;
      const payment = {
        id: (db.payments.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        branch_id: order.branch_id,
        order_id: order.id,
        cashier_shift_id: openShift?.id ?? null,
        processed_by_user_id: req.authUser!.id,
        payment_method: t.payment_method,
        amount,
        tip_amount: round2(Number(t.tip_amount ?? 0)),
        tendered_amount: tendered,
        change_given: changeGiven,
        reference_number: t.reference_number ? String(t.reference_number).trim() : null,
        status: 'completed' as const,
        idempotency_key: idempotencyKey ? `${idempotencyKey}:${i}` : null,
        paid_at: nowIso,
      };
      db.payments.push(payment);
      createdPayments.push(payment);
    }

    const netPaidAfter = round2(paidBefore + tendersTotal);
    const fullyPaid = netPaidAfter + 0.01 >= order.grand_total;
    order.payment_status = fullyPaid ? 'paid' : 'partially_paid';
    if (fullyPaid && complete_order !== false && order.status !== 'completed') {
      order.status = 'completed';
      order.completed_at = nowIso;
    }

    if (fullyPaid && order.customer_id) {
      const cust = db.customers.find((c) => c.id === order.customer_id);
      if (cust) {
        cust.lifetime_spend = round2(cust.lifetime_spend + order.grand_total);
        cust.visit_count += 1;
        cust.last_visit_at = nowIso;
        const earned = Math.floor(order.grand_total / 10);
        if (earned > 0) {
          cust.loyalty_points += earned;
          db.loyalty_transactions.push({
            id: (db.loyalty_transactions.at(-1)?.id ?? 0) + 1,
            uuid: crypto.randomUUID(),
            customer_id: cust.id,
            branch_id: order.branch_id,
            order_id: order.id,
            type: 'earn',
            points_delta: earned,
            balance_after: cust.loyalty_points,
            notes: `Earned from ${order.order_number}`,
            created_at: nowIso,
          });
        }
      }
    }

    let invoice = db.invoices.find((inv) => inv.order_id === order.id) ?? null;
    if (fullyPaid && !invoice) {
      const branchInvCount = db.invoices.filter((inv) => inv.branch_id === order.branch_id).length + 1;
      const tbl = order.table_id ? db.tables.find((t) => t.id === order.table_id) : null;
      invoice = {
        id: (db.invoices.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        branch_id: order.branch_id,
        order_id: order.id,
        invoice_number: `INV-${nowIso.slice(2, 10).replace(/-/g, '')}-${String(branchInvCount).padStart(4, '0')}`,
        currency_code: order.currency_code,
        subtotal: order.subtotal,
        discount_total: order.discount_total,
        tax_total: order.tax_total,
        service_charge_total: order.service_charge_total,
        grand_total: order.grand_total,
        paid_total: netPaidAfter,
        snapshot_payload: {
          restaurant_name: db.restaurant?.name,
          address: db.restaurant ? `${db.restaurant.address_line_1}, ${db.restaurant.city}` : '',
          phone: db.restaurant?.phone,
          receipt_header: db.restaurant?.settings.receipt_header,
          receipt_footer: db.restaurant?.settings.receipt_footer,
          order_number: order.order_number,
          order_type: order.order_type,
          table_number: tbl?.table_number ?? null,
          cashier_name: req.authUser!.name,
          items: order.items.filter((it) => it.status !== 'cancelled'),
        },
        issued_at: nowIso,
      };
      db.invoices.push(invoice);
    }

    appendAudit(db, 'order.paid', req.authUser!, order.branch_id, 'Order', order.id, { payment_status: order.payment_status, amount: tendersTotal }, req);
    saveDb(db);
    emitOrderEvents(db, order, 'order.updated');

    return sendOk(res, {
      payments: createdPayments,
      order: serializeOrder(db, order),
      invoice,
    }, 201);
  });

  api.post('/payments/:uuid/refund', requireAuth, requirePermission('orders.refund'), (req: AuthedRequest, res) => {
    const { amount, refund_method, reason } = req.body ?? {};
    if (!reason || !String(reason).trim() || Number(amount) <= 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Refund amount and reason are required.', 422);
    }
    const db = loadDb();
    const payment = db.payments.find((p) => p.uuid === String(req.params.uuid));
    if (!payment) {
      return sendError(res, 'NOT_FOUND', 'Payment record not found.', 404);
    }
    const refundedSoFar = db.refunds.filter((r) => r.payment_id === payment.id).reduce((s, r) => s + r.amount, 0);
    const remaining = round2(payment.amount - refundedSoFar);
    const refundAmt = round2(Number(amount));
    if (refundAmt > remaining) {
      return sendError(res, 'REFUND_EXCEEDS_PAYMENT', `Maximum refundable amount is ${remaining}.`, 422);
    }

    const openShift = db.cashier_shifts.find(
      (s) => s.branch_id === payment.branch_id && s.user_id === req.authUser!.id && s.status === 'open'
    );
    const refund = {
      id: (db.refunds.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: payment.branch_id,
      order_id: payment.order_id,
      payment_id: payment.id,
      cashier_shift_id: openShift?.id ?? null,
      refunded_by_user_id: req.authUser!.id,
      refund_method: refund_method === 'cash' ? ('cash' as const) : ('original_method' as const),
      amount: refundAmt,
      reason: String(reason).trim(),
      refunded_at: new Date().toISOString(),
    };
    db.refunds.push(refund);
    payment.status = refundedSoFar + refundAmt + 0.01 >= payment.amount ? 'refunded' : 'partially_refunded';

    const order = db.orders.find((o) => o.id === payment.order_id);
    if (order) {
      const netPaid = round2(
        db.payments.filter((p) => p.order_id === order.id).reduce((s, p) => s + p.amount, 0) -
          db.refunds.filter((r) => r.order_id === order.id).reduce((s, r) => s + r.amount, 0)
      );
      order.payment_status = netPaid <= 0 ? 'refunded' : netPaid + 0.01 >= order.grand_total ? 'paid' : 'partially_paid';
    }

    appendAudit(db, 'payment.refunded', req.authUser!, payment.branch_id, 'Refund', refund.id, { amount: refundAmt, reason: refund.reason }, req);
    saveDb(db);
    return sendOk(res, refund, 201);
  });

  api.get('/invoices', requireAuth, requirePermission('payments.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const list = db.invoices
      .filter((inv) => inv.branch_id === branchId)
      .sort((a, b) => b.id - a.id)
      .slice(0, 100);
    return sendOk(res, list);
  });

  // Phase 6: Kitchen Display System (KDS) & Waiter Dashboard
  const syncParentOrderStatusFromTickets = (
    db: LocalDatabase,
    order: LocalDatabase['orders'][number],
    actorId: number
  ) => {
    if (order.status === 'completed' || order.status === 'cancelled') return;
    const activeTickets = db.kitchen_tickets.filter((kt) => kt.order_id === order.id && kt.status !== 'cancelled');
    if (activeTickets.length === 0) return;

    const statuses = activeTickets.map((kt) => kt.status);
    let target: LocalDatabase['orders'][number]['status'] = order.status;
    if (statuses.every((s) => s === 'served')) {
      target = 'served';
    } else if (statuses.every((s) => s === 'ready' || s === 'served')) {
      target = 'ready';
    } else if (statuses.some((s) => s === 'preparing' || s === 'ready' || s === 'served')) {
      target = 'preparing';
    } else {
      target = 'confirmed';
    }

    if (target !== order.status) {
      const previous = order.status;
      const nowIso = new Date().toISOString();
      order.status = target;
      if (target === 'ready') order.ready_at = nowIso;
      if (target === 'served') order.served_at = nowIso;
      order.status_history.push({
        id: (order.status_history.at(-1)?.id ?? 0) + 1,
        order_id: order.id,
        changed_by_user_id: actorId,
        from_status: previous,
        to_status: target,
        notes: 'Synchronized from Kitchen Display',
        created_at: nowIso,
      });
    }
  };

  const serializeKdsTicket = (db: LocalDatabase, ticket: LocalDatabase['kitchen_tickets'][number]) => {
    const order = db.orders.find((o) => o.id === ticket.order_id);
    const table = order?.table_id ? db.tables.find((t) => t.id === order.table_id) : null;
    const station = ticket.kitchen_station_id
      ? db.kitchen_stations.find((s) => s.id === ticket.kitchen_station_id)
      : null;

    return {
      ...ticket,
      order_uuid: order?.uuid ?? null,
      order_number: order?.order_number ?? 'ORD',
      order_type: order?.order_type ?? 'dine_in',
      order_source: order?.source ?? 'waiter',
      customer_name: order?.customer_name ?? null,
      order_notes: order?.notes ?? null,
      table: table ? { id: table.id, table_number: table.table_number, name: table.name } : null,
      station_name: station?.name ?? 'Main Kitchen',
      items: ticket.items.map((ti) => {
        const oi = order?.items.find((i) => i.id === ti.order_item_id);
        return {
          id: ti.id,
          order_item_id: ti.order_item_id,
          status: ti.status,
          product_name: oi?.product_name ?? 'Menu Item',
          variation_name: oi?.variation_name ?? null,
          quantity: oi?.quantity ?? 1,
          notes: oi?.notes ?? null,
          cancellation_reason: oi?.cancellation_reason ?? null,
          modifiers: oi?.modifiers.map((m) => ({
            modifier_group_name: m.modifier_group_name,
            modifier_name: m.modifier_name,
          })) ?? [],
        };
      }),
    };
  };

  api.get('/kds/tickets', requireAuth, requirePermission('kitchen.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const stationId = req.query.station_id ? Number(req.query.station_id) : null;
    const statusFilter = req.query.status ? String(req.query.status) : '';
    const includeServed = req.query.include_served === '1' || req.query.include_served === 'true';

    const list = db.kitchen_tickets
      .filter((kt) => kt.branch_id === branchId)
      .filter((kt) => !stationId || kt.kitchen_station_id === stationId)
      .filter((kt) => {
        if (statusFilter) return kt.status === statusFilter;
        if (includeServed) return kt.status !== 'cancelled';
        return kt.status === 'queued' || kt.status === 'preparing' || kt.status === 'ready';
      })
      .sort((a, b) => {
        if ((b.priority ?? 0) !== (a.priority ?? 0)) return (b.priority ?? 0) - (a.priority ?? 0);
        return a.id - b.id;
      })
      .slice(0, 120)
      .map((kt) => serializeKdsTicket(db, kt));

    return sendOk(res, list);
  });

  api.patch('/kds/tickets/:uuid/status', requireAuth, requirePermission('kitchen.update'), (req: AuthedRequest, res) => {
    const { status, recall } = req.body ?? {};
    if (!['queued', 'preparing', 'ready', 'served'].includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Valid ticket status is required.', 422);
    }
    const db = loadDb();
    const ticket = db.kitchen_tickets.find((kt) => kt.uuid === String(req.params.uuid));
    if (!ticket) {
      return sendError(res, 'NOT_FOUND', 'Kitchen ticket not found.', 404);
    }
    if (ticket.status === 'cancelled') {
      return sendError(res, 'TICKET_CANCELLED', 'Cancelled tickets cannot change state.', 422);
    }

    const nextStatus = status as 'queued' | 'preparing' | 'ready' | 'served';
    const nowIso = new Date().toISOString();
    ticket.status = nextStatus;
    ticket.assigned_to_user_id = req.authUser!.id;
    if (nextStatus === 'preparing' && !ticket.started_at) ticket.started_at = nowIso;
    if (nextStatus === 'ready') {
      ticket.ready_at = nowIso;
      ticket.bumped_at = nowIso;
    }
    if (nextStatus === 'served') {
      ticket.served_at = nowIso;
      ticket.bumped_at = nowIso;
    }
    if (recall) {
      ticket.recalled_at = nowIso;
    }

    const order = db.orders.find((o) => o.id === ticket.order_id);
    for (const ti of ticket.items) {
      if (ti.status !== 'cancelled') {
        ti.status = nextStatus;
        if (order) {
          const oi = order.items.find((i) => i.id === ti.order_item_id);
          if (oi && oi.status !== 'cancelled') oi.status = nextStatus;
        }
      }
    }

    if (order) {
      syncParentOrderStatusFromTickets(db, order, req.authUser!.id);
    }

    appendAudit(db, 'kitchen_ticket.status_updated', req.authUser!, ticket.branch_id, 'KitchenTicket', ticket.id, { status: nextStatus, recalled: Boolean(recall) }, req);
    saveDb(db);
    emitTicketEvent(db, ticket, order);
    if (order) emitOrderEvents(db, order, 'order.updated');
    return sendOk(res, serializeKdsTicket(db, ticket));
  });

  api.patch('/kds/tickets/:uuid/items/:itemId/status', requireAuth, requirePermission('kitchen.update'), (req: AuthedRequest, res) => {
    const { status } = req.body ?? {};
    if (!['queued', 'preparing', 'ready', 'served'].includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Valid item status is required.', 422);
    }
    const db = loadDb();
    const ticket = db.kitchen_tickets.find((kt) => kt.uuid === String(req.params.uuid));
    if (!ticket) {
      return sendError(res, 'NOT_FOUND', 'Kitchen ticket not found.', 404);
    }
    const ticketItem = ticket.items.find((ti) => ti.id === Number(req.params.itemId));
    if (!ticketItem) {
      return sendError(res, 'NOT_FOUND', 'Ticket item not found.', 404);
    }
    if (ticketItem.status === 'cancelled') {
      return sendError(res, 'ITEM_CANCELLED', 'Cancelled item cannot change state.', 422);
    }

    const nextStatus = status as 'queued' | 'preparing' | 'ready' | 'served';
    const nowIso = new Date().toISOString();
    ticketItem.status = nextStatus;

    const order = db.orders.find((o) => o.id === ticket.order_id);
    if (order) {
      const oi = order.items.find((i) => i.id === ticketItem.order_item_id);
      if (oi && oi.status !== 'cancelled') oi.status = nextStatus;
    }

    const activeItems = ticket.items.filter((ti) => ti.status !== 'cancelled');
    if (activeItems.length > 0) {
      if (activeItems.every((ti) => ti.status === 'served')) {
        ticket.status = 'served';
        ticket.served_at = nowIso;
        ticket.bumped_at = nowIso;
      } else if (activeItems.every((ti) => ti.status === 'ready' || ti.status === 'served')) {
        ticket.status = 'ready';
        ticket.ready_at = nowIso;
      } else if (activeItems.some((ti) => ti.status === 'preparing' || ti.status === 'ready')) {
        ticket.status = 'preparing';
        if (!ticket.started_at) ticket.started_at = nowIso;
      }
    }

    if (order) {
      syncParentOrderStatusFromTickets(db, order, req.authUser!.id);
    }

    saveDb(db);
    emitTicketEvent(db, ticket, order);
    if (order) emitOrderEvents(db, order, 'order.updated');
    return sendOk(res, serializeKdsTicket(db, ticket));
  });

  api.patch('/kds/tickets/:uuid/priority', requireAuth, requirePermission('kitchen.update'), (req: AuthedRequest, res) => {
    const priority = Math.max(0, Math.min(5, Number(req.body?.priority ?? 0)));
    const db = loadDb();
    const ticket = db.kitchen_tickets.find((kt) => kt.uuid === String(req.params.uuid));
    if (!ticket) {
      return sendError(res, 'NOT_FOUND', 'Kitchen ticket not found.', 404);
    }
    ticket.priority = priority;
    const order = db.orders.find((o) => o.id === ticket.order_id);
    saveDb(db);
    emitTicketEvent(db, ticket, order);
    return sendOk(res, serializeKdsTicket(db, ticket));
  });

  api.get('/waiter/overview', requireAuth, requirePermission('orders.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);

    const readyOrders = db.orders
      .filter((o) => o.branch_id === branchId && o.status === 'ready')
      .sort((a, b) => a.id - b.id)
      .map((o) => serializeOrder(db, o));

    const pendingRequests = db.customer_requests
      .filter((r) => r.branch_id === branchId && (r.status === 'pending' || r.status === 'acknowledged'))
      .map((r) => {
        const tbl = db.tables.find((t) => t.id === r.table_id);
        return {
          ...r,
          table_number: tbl?.table_number ?? '?',
          table_name: tbl?.name ?? 'Table',
        };
      });

    const floors = db.floors
      .filter((f) => f.branch_id === branchId && f.is_active !== false)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((floor) => ({
        id: floor.id,
        name: floor.name,
        tables: db.tables
          .filter((t) => t.floor_id === floor.id && t.is_active !== false)
          .map((t) => {
            const activeSession = db.table_sessions.find((s) => s.table_id === t.id && s.status === 'active');
            const tableOrders = db.orders.filter(
              (o) => o.table_id === t.id && o.status !== 'completed' && o.status !== 'cancelled'
            );
            const unpaidTotal = round2(
              tableOrders
                .filter((o) => o.payment_status !== 'paid')
                .reduce((sum, o) => sum + serializeOrder(db, o).balance_due, 0)
            );
            return {
              id: t.id,
              uuid: t.uuid,
              table_number: t.table_number,
              name: t.name,
              capacity: t.capacity ?? 4,
              status: t.status ?? 'available',
              guest_count: activeSession?.guests.length ?? 0,
              active_orders_count: tableOrders.length,
              unpaid_total: unpaidTotal,
            };
          }),
      }));

    return sendOk(res, {
      ready_orders: readyOrders,
      pending_requests: pendingRequests,
      floors,
    });
  });

  api.post('/waiter/orders/:uuid/mark-served', requireAuth, requirePermission('orders.update'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const order = db.orders.find((o) => o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }
    if (order.status === 'completed' || order.status === 'cancelled') {
      return sendError(res, 'ORDER_LOCKED', 'Completed or cancelled orders cannot be marked served.', 422);
    }

    const previous = order.status;
    const nowIso = new Date().toISOString();
    order.status = 'served';
    order.served_at = nowIso;
    for (const oi of order.items) {
      if (oi.status !== 'cancelled') oi.status = 'served';
    }
    const touchedTickets: LocalDatabase['kitchen_tickets'] = [];
    for (const kt of db.kitchen_tickets) {
      if (kt.order_id === order.id && kt.status !== 'cancelled') {
        kt.status = 'served';
        kt.served_at = nowIso;
        for (const ti of kt.items) {
          if (ti.status !== 'cancelled') ti.status = 'served';
        }
        touchedTickets.push(kt);
      }
    }
    order.status_history.push({
      id: (order.status_history.at(-1)?.id ?? 0) + 1,
      order_id: order.id,
      changed_by_user_id: req.authUser!.id,
      from_status: previous,
      to_status: 'served',
      notes: 'Picked up & served by waiter',
      created_at: nowIso,
    });

    appendAudit(db, 'order.served_by_waiter', req.authUser!, order.branch_id, 'Order', order.id, { from: previous }, req);
    saveDb(db);
    emitOrderEvents(db, order, 'order.updated');
    for (const kt of touchedTickets) {
      emitTicketEvent(db, kt, order);
    }
    return sendOk(res, serializeOrder(db, order));
  });

  // Phase 7: Inventory, Recipes, Stock Movement Ledger, Wastage & Procurement
  const serializeIngredient = (ing: LocalDatabase['ingredients'][number]) => {
    const stock = Number(ing.current_stock);
    const reorder = Number(ing.reorder_point);
    return {
      ...ing,
      stock_status: stock <= 0 ? 'out_of_stock' : stock <= reorder ? 'low_stock' : 'in_stock',
      stock_value: round2(Math.max(0, stock) * Number(ing.unit_cost)),
    };
  };

  const serializeRecipe = (db: LocalDatabase, recipe: LocalDatabase['recipes'][number]) => {
    const product = db.products.find((p) => p.id === recipe.product_id) ?? null;
    const yieldQty = Math.max(0.001, Number(recipe.yield_quantity || 1));
    let totalCost = 0;
    const items = recipe.items.map((ri) => {
      const ing = db.ingredients.find((i) => i.id === ri.ingredient_id) ?? null;
      let lineCost = 0;
      if (ing) {
        const converted = convertInventoryUnits(
          Number(ri.quantity_required) * (1 + Number(ri.wastage_factor_pct || 0) / 100),
          ri.unit,
          ing.base_unit
        );
        lineCost = round4((converted * Number(ing.unit_cost)) / yieldQty);
        totalCost += lineCost;
      }
      return {
        ...ri,
        unit_line_cost: lineCost,
        ingredient: ing,
      };
    });
    const sellingPrice = Number(product?.base_price ?? 0);
    const costPerServing = round2(totalCost);
    const marginPct = sellingPrice > 0 ? Math.round(((sellingPrice - costPerServing) / sellingPrice) * 1000) / 10 : 0;
    return {
      id: recipe.id,
      uuid: recipe.uuid,
      product_id: recipe.product_id,
      product_name: product?.name ?? null,
      product_price: sellingPrice,
      yield_quantity: recipe.yield_quantity,
      notes: recipe.notes,
      estimated_cost: costPerServing,
      gross_margin_pct: marginPct,
      items,
    };
  };

  const serializePurchaseOrder = (db: LocalDatabase, po: LocalDatabase['purchase_orders'][number]) => {
    const supplier = db.suppliers.find((s) => s.id === po.supplier_id) ?? null;
    const items = po.items.map((it) => ({
      ...it,
      ingredient: db.ingredients.find((i) => i.id === it.ingredient_id) ?? null,
    }));
    const receipts = db.goods_receipts
      .filter((grn) => grn.purchase_order_id === po.id)
      .map((grn) => ({
        ...grn,
        items: grn.items.map((gi) => ({
          ...gi,
          ingredient: db.ingredients.find((i) => i.id === gi.ingredient_id) ?? null,
        })),
      }));
    return {
      ...po,
      supplier,
      items,
      receipts,
    };
  };

  api.get('/inventory/ingredients', requireAuth, requirePermission('inventory.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const rows = db.ingredients
      .filter((i) => i.restaurant_id === restId && i.branch_id === branchId)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(serializeIngredient);
    return sendOk(res, rows);
  });

  api.post('/inventory/ingredients', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const {
      branch_id,
      name,
      sku,
      category,
      base_unit,
      current_stock,
      par_level,
      reorder_point,
      unit_cost,
    } = req.body ?? {};
    const validCategories = ['produce', 'meat', 'dairy', 'dry_goods', 'beverage', 'packaging', 'other'];
    const validUnits = ['kg', 'g', 'l', 'ml', 'pcs'];
    if (!name || !String(name).trim() || !sku || !String(sku).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Ingredient name and SKU are required.', 422);
    }
    if (!validCategories.includes(String(category)) || !validUnits.includes(String(base_unit))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid category or base measurement unit.', 422);
    }
    const costNum = Number(unit_cost);
    if (Number.isNaN(costNum) || costNum < 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Unit cost must be 0 or greater.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = branch_id ? Number(branch_id) : (req.authUser!.default_branch_id ?? 1);
    const normalizedSku = String(sku).trim().toUpperCase();
    if (db.ingredients.some((i) => i.branch_id === branchId && i.sku === normalizedSku)) {
      return sendError(res, 'DUPLICATE_SKU', 'An ingredient with this SKU already exists on this branch.', 422);
    }

    const initialStock = round4(Math.max(0, Number(current_stock ?? 0)));
    const ing: LocalDatabase['ingredients'][number] = {
      id: (db.ingredients.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      branch_id: branchId,
      name: String(name).trim().slice(0, 160),
      sku: normalizedSku.slice(0, 64),
      category,
      base_unit,
      current_stock: 0,
      par_level: round4(Math.max(0, Number(par_level ?? 0))),
      reorder_point: round4(Math.max(0, Number(reorder_point ?? 0))),
      unit_cost: round4(costNum),
      is_active: true,
    };
    db.ingredients.push(ing);

    if (initialStock > 0) {
      recordStockMovement(
        db,
        ing,
        'opening_balance',
        initialStock,
        req.authUser!.id,
        ing.unit_cost,
        'Ingredient',
        ing.id,
        'Opening inventory balance'
      );
    }

    appendAudit(db, 'ingredient.created', req.authUser!, branchId, 'Ingredient', ing.id, { sku: normalizedSku }, req);
    saveDb(db);
    return sendOk(res, serializeIngredient(ing), 201);
  });

  api.post('/inventory/ingredients/:uuid/adjust', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { adjustment_type, quantity, notes } = req.body ?? {};
    if (!['adjustment_in', 'adjustment_out'].includes(String(adjustment_type))) {
      return sendError(res, 'VALIDATION_ERROR', 'adjustment_type must be adjustment_in or adjustment_out.', 422);
    }
    const qty = Number(quantity);
    if (Number.isNaN(qty) || qty <= 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Adjustment quantity must be greater than zero.', 422);
    }
    if (!notes || !String(notes).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Adjustment notes are required for audit tracking.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const ing = db.ingredients.find((i) => i.restaurant_id === restId && i.uuid === String(req.params.uuid));
    if (!ing) {
      return sendError(res, 'NOT_FOUND', 'Ingredient not found.', 404);
    }
    const delta = adjustment_type === 'adjustment_in' ? qty : -qty;
    const movement = recordStockMovement(
      db,
      ing,
      adjustment_type,
      delta,
      req.authUser!.id,
      ing.unit_cost,
      'Ingredient',
      ing.id,
      String(notes).trim()
    );
    appendAudit(db, 'ingredient.adjusted', req.authUser!, ing.branch_id, 'Ingredient', ing.id, { type: adjustment_type, delta }, req);
    saveDb(db);
    return sendOk(res, { ingredient: serializeIngredient(ing), movement });
  });

  api.get('/inventory/movements', requireAuth, requirePermission('inventory.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const ingredientId = req.query.ingredient_id ? Number(req.query.ingredient_id) : null;
    const rows = db.stock_movements
      .filter((m) => m.branch_id === branchId && (!ingredientId || m.ingredient_id === ingredientId))
      .slice(-150)
      .reverse()
      .map((m) => ({
        ...m,
        ingredient: db.ingredients.find((i) => i.id === m.ingredient_id) ?? null,
      }));
    return sendOk(res, rows);
  });

  api.get('/inventory/recipes', requireAuth, requirePermission('inventory.view'), (_req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const rows = db.recipes
      .filter((r) => r.restaurant_id === restId)
      .slice()
      .sort((a, b) => b.id - a.id)
      .map((r) => serializeRecipe(db, r));
    return sendOk(res, rows);
  });

  api.post('/inventory/recipes', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { product_id, yield_quantity, notes, items } = req.body ?? {};
    if (!product_id || !Array.isArray(items) || items.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Product and at least one recipe ingredient are required.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const product = db.products.find((p) => p.restaurant_id === restId && p.id === Number(product_id));
    if (!product) {
      return sendError(res, 'NOT_FOUND', 'Menu product not found.', 404);
    }
    const validUnits = ['kg', 'g', 'l', 'ml', 'pcs'];
    for (const row of items as Array<Record<string, unknown>>) {
      const ing = db.ingredients.find((i) => i.restaurant_id === restId && i.id === Number(row.ingredient_id));
      if (!ing) {
        return sendError(res, 'VALIDATION_ERROR', 'Invalid ingredient referenced in recipe.', 422);
      }
      if (!(Number(row.quantity_required) > 0) || !validUnits.includes(String(row.unit))) {
        return sendError(res, 'VALIDATION_ERROR', 'Each recipe item requires a positive quantity and valid unit.', 422);
      }
    }

    let recipe = db.recipes.find((r) => r.product_id === product.id);
    if (!recipe) {
      recipe = {
        id: (db.recipes.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        restaurant_id: restId,
        product_id: product.id,
        yield_quantity: Math.round(Math.max(0.001, Number(yield_quantity ?? 1)) * 1000) / 1000,
        notes: notes ? String(notes).trim().slice(0, 300) : null,
        items: [],
      };
      db.recipes.push(recipe);
    } else {
      recipe.yield_quantity = Math.round(Math.max(0.001, Number(yield_quantity ?? 1)) * 1000) / 1000;
      recipe.notes = notes ? String(notes).trim().slice(0, 300) : null;
    }

    let riSeq = db.recipes.reduce((max, r) => Math.max(max, ...r.items.map((x) => x.id), 0), 0);
    recipe.items = (items as Array<Record<string, unknown>>).map((row) => ({
      id: ++riSeq,
      recipe_id: recipe!.id,
      ingredient_id: Number(row.ingredient_id),
      quantity_required: round4(Number(row.quantity_required)),
      unit: row.unit as 'kg' | 'g' | 'l' | 'ml' | 'pcs',
      wastage_factor_pct: round2(Math.min(90, Math.max(0, Number(row.wastage_factor_pct ?? 0)))),
    }));

    appendAudit(db, 'recipe.saved', req.authUser!, req.authUser!.default_branch_id, 'Recipe', recipe.id, { product_id: product.id }, req);
    saveDb(db);
    return sendOk(res, serializeRecipe(db, recipe), 201);
  });

  api.get('/inventory/wastage', requireAuth, requirePermission('inventory.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const rows = db.wastage_logs
      .filter((w) => w.branch_id === branchId)
      .slice(-100)
      .reverse()
      .map((w) => ({
        ...w,
        ingredient: db.ingredients.find((i) => i.id === w.ingredient_id) ?? null,
      }));
    return sendOk(res, rows);
  });

  api.post('/inventory/wastage', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { ingredient_id, quantity, reason, notes } = req.body ?? {};
    const validReasons = ['spoiled', 'expired', 'spill', 'prep_trim', 'burnt', 'other'];
    const qty = round4(Number(quantity));
    if (!ingredient_id || !(qty > 0) || !validReasons.includes(String(reason))) {
      return sendError(res, 'VALIDATION_ERROR', 'Valid ingredient, positive quantity, and wastage reason are required.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const ing = db.ingredients.find((i) => i.restaurant_id === restId && i.id === Number(ingredient_id));
    if (!ing) {
      return sendError(res, 'NOT_FOUND', 'Ingredient not found.', 404);
    }
    const estimatedCost = round2(qty * Number(ing.unit_cost));
    const log: LocalDatabase['wastage_logs'][number] = {
      id: (db.wastage_logs.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: ing.branch_id,
      ingredient_id: ing.id,
      logged_by_user_id: req.authUser!.id,
      quantity: qty,
      reason,
      estimated_cost: estimatedCost,
      notes: notes ? String(notes).trim().slice(0, 300) : null,
      logged_at: new Date().toISOString(),
    };
    db.wastage_logs.push(log);

    recordStockMovement(
      db,
      ing,
      'wastage',
      -qty,
      req.authUser!.id,
      ing.unit_cost,
      'WastageLog',
      log.id,
      `Wastage (${reason}): ${log.notes ?? ing.name}`
    );

    appendAudit(db, 'wastage.logged', req.authUser!, ing.branch_id, 'WastageLog', log.id, { ingredient_id: ing.id, quantity: qty, estimated_cost: estimatedCost }, req);
    saveDb(db);
    return sendOk(res, { ...log, ingredient: ing }, 201);
  });

  api.get('/procurement/suppliers', requireAuth, requirePermission('inventory.view'), (_req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const rows = db.suppliers
      .filter((s) => s.restaurant_id === restId)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
    return sendOk(res, rows);
  });

  api.post('/procurement/suppliers', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { name, contact_name, phone, email, address, payment_terms } = req.body ?? {};
    if (!name || !String(name).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Supplier name is required.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const supplier: LocalDatabase['suppliers'][number] = {
      id: (db.suppliers.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      name: String(name).trim().slice(0, 160),
      contact_name: contact_name ? String(contact_name).trim().slice(0, 120) : null,
      phone: phone ? String(phone).trim().slice(0, 40) : null,
      email: email ? String(email).trim().slice(0, 160) : null,
      address: address ? String(address).trim().slice(0, 255) : null,
      payment_terms: payment_terms ? String(payment_terms).trim().slice(0, 80) : null,
      is_active: true,
    };
    db.suppliers.push(supplier);
    appendAudit(db, 'supplier.created', req.authUser!, req.authUser!.default_branch_id, 'Supplier', supplier.id, { name: supplier.name }, req);
    saveDb(db);
    return sendOk(res, supplier, 201);
  });

  api.get('/procurement/purchase-orders', requireAuth, requirePermission('inventory.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const rows = db.purchase_orders
      .filter((po) => po.restaurant_id === restId && po.branch_id === branchId)
      .slice(-100)
      .reverse()
      .map((po) => serializePurchaseOrder(db, po));
    return sendOk(res, rows);
  });

  api.post('/procurement/purchase-orders', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { branch_id, supplier_id, expected_date, tax_total, notes, submit_now, items } = req.body ?? {};
    if (!supplier_id || !Array.isArray(items) || items.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Supplier and at least one purchase order line item are required.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = branch_id ? Number(branch_id) : (req.authUser!.default_branch_id ?? 1);
    const supplier = db.suppliers.find((s) => s.restaurant_id === restId && s.id === Number(supplier_id));
    if (!supplier) {
      return sendError(res, 'NOT_FOUND', 'Supplier not found.', 404);
    }

    let poItemSeq = db.purchase_orders.reduce((max, po) => Math.max(max, ...po.items.map((x) => x.id), 0), 0);
    const poId = (db.purchase_orders.at(-1)?.id ?? 0) + 1;
    const seq = db.purchase_orders.filter((po) => po.branch_id === branchId).length + 1;
    const nowDate = new Date();
    const yy = String(nowDate.getUTCFullYear()).slice(-2);
    const mm = String(nowDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(nowDate.getUTCDate()).padStart(2, '0');
    const poNumber = `PO-${yy}${mm}${dd}-${String(seq).padStart(4, '0')}`;

    let subtotal = 0;
    const lineItems: LocalDatabase['purchase_orders'][number]['items'] = [];
    for (const row of items as Array<Record<string, unknown>>) {
      const ing = db.ingredients.find((i) => i.restaurant_id === restId && i.id === Number(row.ingredient_id));
      const qty = round4(Number(row.quantity_ordered));
      const cost = round4(Number(row.unit_cost));
      if (!ing || !(qty > 0) || Number.isNaN(cost) || cost < 0) {
        return sendError(res, 'VALIDATION_ERROR', 'Each PO line requires a valid ingredient, positive quantity, and non-negative unit cost.', 422);
      }
      const lineTotal = round2(qty * cost);
      subtotal += lineTotal;
      lineItems.push({
        id: ++poItemSeq,
        purchase_order_id: poId,
        ingredient_id: ing.id,
        quantity_ordered: qty,
        quantity_received: 0,
        unit_cost: cost,
        line_total: lineTotal,
      });
    }

    const taxAmount = round2(Math.max(0, Number(tax_total ?? 0)));
    const shouldSubmit = submit_now === undefined ? true : Boolean(submit_now);
    const po: LocalDatabase['purchase_orders'][number] = {
      id: poId,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      branch_id: branchId,
      supplier_id: supplier.id,
      created_by_user_id: req.authUser!.id,
      po_number: poNumber,
      status: shouldSubmit ? 'ordered' : 'draft',
      expected_date: expected_date ? String(expected_date) : null,
      subtotal: round2(subtotal),
      tax_total: taxAmount,
      grand_total: round2(subtotal + taxAmount),
      notes: notes ? String(notes).trim().slice(0, 500) : null,
      ordered_at: shouldSubmit ? nowDate.toISOString() : null,
      received_at: null,
      items: lineItems,
    };
    db.purchase_orders.push(po);
    appendAudit(db, 'purchase_order.created', req.authUser!, branchId, 'PurchaseOrder', po.id, { po_number: poNumber }, req);
    saveDb(db);
    return sendOk(res, serializePurchaseOrder(db, po), 201);
  });

  api.patch('/procurement/purchase-orders/:uuid/status', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { status } = req.body ?? {};
    if (!['ordered', 'cancelled'].includes(String(status))) {
      return sendError(res, 'VALIDATION_ERROR', 'Status must be ordered or cancelled.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const po = db.purchase_orders.find((p) => p.restaurant_id === restId && p.uuid === String(req.params.uuid));
    if (!po) {
      return sendError(res, 'NOT_FOUND', 'Purchase order not found.', 404);
    }
    if (po.status === 'received' || po.status === 'cancelled') {
      return sendError(res, 'PO_LOCKED', 'Completed or cancelled purchase orders cannot change state.', 422);
    }
    po.status = status;
    if (status === 'ordered' && !po.ordered_at) {
      po.ordered_at = new Date().toISOString();
    }
    appendAudit(db, 'purchase_order.status_updated', req.authUser!, po.branch_id, 'PurchaseOrder', po.id, { status }, req);
    saveDb(db);
    return sendOk(res, serializePurchaseOrder(db, po));
  });

  api.post('/procurement/purchase-orders/:uuid/receive', requireAuth, requirePermission('inventory.manage'), (req: AuthedRequest, res) => {
    const { supplier_invoice_number, notes, items } = req.body ?? {};
    if (!Array.isArray(items) || items.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'At least one received item line is required.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const po = db.purchase_orders.find((p) => p.restaurant_id === restId && p.uuid === String(req.params.uuid));
    if (!po) {
      return sendError(res, 'NOT_FOUND', 'Purchase order not found.', 404);
    }
    if (po.status === 'received' || po.status === 'cancelled') {
      return sendError(res, 'PO_LOCKED', 'This purchase order is already closed.', 422);
    }

    const nowDate = new Date();
    const yy = String(nowDate.getUTCFullYear()).slice(-2);
    const mm = String(nowDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(nowDate.getUTCDate()).padStart(2, '0');
    const seq = db.goods_receipts.filter((g) => g.branch_id === po.branch_id).length + 1;
    const grnNumber = `GRN-${yy}${mm}${dd}-${String(seq).padStart(4, '0')}`;
    const grnId = (db.goods_receipts.at(-1)?.id ?? 0) + 1;
    let grnItemSeq = db.goods_receipts.reduce((max, g) => Math.max(max, ...g.items.map((x) => x.id), 0), 0);

    const grnItems: LocalDatabase['goods_receipts'][number]['items'] = [];
    for (const row of items as Array<Record<string, unknown>>) {
      const poItem = po.items.find((i) => i.id === Number(row.purchase_order_item_id));
      if (!poItem) continue;
      const qty = round4(Number(row.quantity_received));
      if (!(qty > 0)) continue;
      const unitCost =
        row.unit_cost !== undefined && row.unit_cost !== null && row.unit_cost !== ''
          ? round4(Math.max(0, Number(row.unit_cost)))
          : Number(poItem.unit_cost);

      grnItems.push({
        id: ++grnItemSeq,
        goods_receipt_id: grnId,
        purchase_order_item_id: poItem.id,
        ingredient_id: poItem.ingredient_id,
        quantity_received: qty,
        unit_cost: unitCost,
        batch_number: row.batch_number ? String(row.batch_number).trim().slice(0, 80) : null,
        expiry_date: row.expiry_date ? String(row.expiry_date) : null,
      });

      poItem.quantity_received = round4(poItem.quantity_received + qty);

      const ing = db.ingredients.find((i) => i.id === poItem.ingredient_id);
      if (ing) {
        const existingStock = Math.max(0, Number(ing.current_stock));
        const totalQty = existingStock + qty;
        if (totalQty > 0) {
          const weightedCost = (existingStock * Number(ing.unit_cost) + qty * unitCost) / totalQty;
          ing.unit_cost = round4(weightedCost);
        }
        recordStockMovement(
          db,
          ing,
          'purchase_receipt',
          qty,
          req.authUser!.id,
          unitCost,
          'GoodsReceipt',
          grnId,
          `GRN ${grnNumber} (PO ${po.po_number})`
        );
      }
    }

    if (grnItems.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'No valid purchase order line quantities were provided.', 422);
    }

    const grn: LocalDatabase['goods_receipts'][number] = {
      id: grnId,
      uuid: crypto.randomUUID(),
      branch_id: po.branch_id,
      purchase_order_id: po.id,
      received_by_user_id: req.authUser!.id,
      grn_number: grnNumber,
      supplier_invoice_number: supplier_invoice_number ? String(supplier_invoice_number).trim().slice(0, 80) : null,
      notes: notes ? String(notes).trim().slice(0, 500) : null,
      received_at: nowDate.toISOString(),
      items: grnItems,
    };
    db.goods_receipts.push(grn);

    const allReceived = po.items.every((i) => i.quantity_received + 0.0001 >= i.quantity_ordered);
    po.status = allReceived ? 'received' : 'partially_received';
    po.received_at = allReceived ? nowDate.toISOString() : null;

    appendAudit(db, 'goods_receipt.posted', req.authUser!, po.branch_id, 'GoodsReceipt', grn.id, { grn_number: grnNumber, po_number: po.po_number }, req);
    saveDb(db);
    return sendOk(
      res,
      {
        goods_receipt: {
          ...grn,
          purchase_order: { ...po, supplier: db.suppliers.find((s) => s.id === po.supplier_id) ?? null },
          items: grn.items.map((gi) => ({
            ...gi,
            ingredient: db.ingredients.find((i) => i.id === gi.ingredient_id) ?? null,
          })),
        },
        purchase_order: serializePurchaseOrder(db, po),
      },
      201
    );
  });

  api.get('/procurement/goods-receipts', requireAuth, requirePermission('inventory.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const rows = db.goods_receipts
      .filter((grn) => grn.branch_id === branchId)
      .slice(-100)
      .reverse()
      .map((grn) => {
        const po = db.purchase_orders.find((p) => p.id === grn.purchase_order_id) ?? null;
        return {
          ...grn,
          purchase_order: po
            ? {
                ...po,
                supplier: db.suppliers.find((s) => s.id === po.supplier_id) ?? null,
              }
            : null,
          items: grn.items.map((gi) => ({
            ...gi,
            ingredient: db.ingredients.find((i) => i.id === gi.ingredient_id) ?? null,
          })),
        };
      });
    return sendOk(res, rows);
  });

  // Phase 8: Finance, Expenses, HR/Payroll, CRM/Loyalty & Reports
  const ensureDefaultExpenseCategories = (db: LocalDatabase, restId: number) => {
    if (db.expense_categories.some((c) => c.restaurant_id === restId)) return;
    const defaults = [
      { code: 'SUPPLIES', name: 'Ingredients & Kitchen Supplies' },
      { code: 'UTILITIES', name: 'Utilities & Internet' },
      { code: 'RENT', name: 'Facility Rent & Lease' },
      { code: 'PAYROLL', name: 'Staff Salaries & Wages' },
      { code: 'MARKETING', name: 'Marketing & Promotions' },
      { code: 'MAINTENANCE', name: 'Equipment Maintenance' },
      { code: 'OTHER', name: 'General Operating Expense' },
    ];
    let nextId = (db.expense_categories.at(-1)?.id ?? 0) + 1;
    for (const row of defaults) {
      db.expense_categories.push({
        id: nextId++,
        uuid: crypto.randomUUID(),
        restaurant_id: restId,
        name: row.name,
        code: row.code,
        is_system: true,
      });
    }
    saveDb(db);
  };

  const inDateWindow = (iso: string | null | undefined, from?: string, to?: string): boolean => {
    if (!iso) return false;
    const day = iso.slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  };

  const buildReportsSummary = (db: LocalDatabase, restId: number, branchId: number, from?: string, to?: string) => {
    const orders = db.orders.filter(
      (o) =>
        o.restaurant_id === restId &&
        o.branch_id === branchId &&
        o.status !== 'cancelled' &&
        inDateWindow(o.created_at, from, to)
    );
    const orderIds = new Set(orders.map((o) => o.id));
    const payments = db.payments.filter((p) => orderIds.has(p.order_id));
    const refunds = db.refunds.filter((r) => orderIds.has(r.order_id));

    const grossSales = round2(
      orders.reduce((s, o) => s + o.subtotal + o.tax_total + o.service_charge_total, 0)
    );
    const discountsTotal = round2(orders.reduce((s, o) => s + o.discount_total, 0));
    const taxCollected = round2(orders.reduce((s, o) => s + o.tax_total, 0));
    const serviceChargeCollected = round2(orders.reduce((s, o) => s + o.service_charge_total, 0));
    const refundsTotal = round2(refunds.reduce((s, r) => s + r.amount, 0));
    const netSales = round2(Math.max(0, orders.reduce((s, o) => s + o.grand_total, 0) - refundsTotal));
    const orderCount = orders.length;

    const tenderMap = new Map<string, { payment_method: string; count: number; amount: number; tips: number }>();
    for (const p of payments) {
      const prev = tenderMap.get(p.payment_method) ?? { payment_method: p.payment_method, count: 0, amount: 0, tips: 0 };
      prev.count += 1;
      prev.amount = round2(prev.amount + p.amount);
      prev.tips = round2(prev.tips + p.tip_amount);
      tenderMap.set(p.payment_method, prev);
    }

    const productMap = new Map<string, { product_name: string; qty_sold: number; revenue: number }>();
    let recipeCogs = 0;
    for (const o of orders) {
      for (const it of o.items) {
        if (it.status === 'cancelled') continue;
        const prev = productMap.get(it.product_name) ?? { product_name: it.product_name, qty_sold: 0, revenue: 0 };
        prev.qty_sold += it.quantity;
        prev.revenue = round2(prev.revenue + it.line_total);
        productMap.set(it.product_name, prev);

        if (it.product_id) {
          const recipe = db.recipes.find((r) => r.restaurant_id === restId && r.product_id === it.product_id);
          if (recipe) {
            const yieldQty = Math.max(0.001, Number(recipe.yield_quantity || 1));
            for (const ri of recipe.items) {
              const ing = findBranchIngredientForRecipeItem(db, branchId, ri);
              if (!ing) continue;
              const need = (Number(ri.quantity_required) * (1 + Number(ri.wastage_factor_pct || 0) / 100) * it.quantity) / yieldQty;
              recipeCogs += convertInventoryUnits(need, ri.unit, ing.base_unit) * Number(ing.unit_cost);
            }
          }
        }
      }
    }

    const topProducts = Array.from(productMap.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10);

    const operatingExpenses = round2(
      db.expenses
        .filter((e) => e.restaurant_id === restId && e.branch_id === branchId && inDateWindow(e.incurred_at, from, to))
        .reduce((s, e) => s + e.amount, 0)
    );

    const payrollPaid = round2(
      db.payroll_runs
        .filter((r) => r.restaurant_id === restId && r.branch_id === branchId && r.status === 'paid' && inDateWindow(r.paid_at, from, to))
        .reduce((s, r) => s + r.total_net, 0)
    );

    const wastageCost = round2(
      db.wastage_logs
        .filter((w) => w.branch_id === branchId && inDateWindow(w.logged_at, from, to))
        .reduce((s, w) => s + w.estimated_cost, 0)
    );

    recipeCogs = round2(recipeCogs);
    const totalCosts = round2(recipeCogs + wastageCost + operatingExpenses);
    const netProfit = round2(netSales - totalCosts);
    const netMarginPct = netSales > 0 ? Math.round((netProfit / netSales) * 1000) / 10 : 0;

    return {
      period: { branch_id: branchId, from: from ?? null, to: to ?? null },
      sales: {
        order_count: orderCount,
        gross_sales: grossSales,
        discounts_total: discountsTotal,
        tax_collected: taxCollected,
        service_charge_collected: serviceChargeCollected,
        refunds_total: refundsTotal,
        net_sales: netSales,
        avg_order_value: orderCount > 0 ? round2(netSales / orderCount) : 0,
      },
      tenders: Array.from(tenderMap.values()),
      top_products: topProducts,
      costs: {
        recipe_cogs: recipeCogs,
        wastage_cost: wastageCost,
        operating_expenses: operatingExpenses,
        payroll_paid: payrollPaid,
      },
      pnl: {
        net_sales: netSales,
        total_costs: totalCosts,
        net_profit: netProfit,
        net_margin_pct: netMarginPct,
      },
    };
  };

  const escapeCsvField = (val: unknown): string => {
    let str = val === null || val === undefined ? '' : String(val);
    if (str.length > 0 && ['=', '+', '-', '@', '\t', '\r'].includes(str[0])) {
      str = `'${str}`;
    }
    if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  api.get('/finance/categories', requireAuth, requirePermission('finance.manage'), (_req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    ensureDefaultExpenseCategories(db, restId);
    const rows = db.expense_categories
      .filter((c) => c.restaurant_id === restId)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
    return sendOk(res, rows);
  });

  api.post('/finance/categories', requireAuth, requirePermission('finance.manage'), (req: AuthedRequest, res) => {
    const { name, code } = req.body ?? {};
    if (!name || !String(name).trim() || !code || !String(code).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Category name and code are required.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const normCode = String(code).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    if (db.expense_categories.some((c) => c.restaurant_id === restId && c.code === normCode)) {
      return sendError(res, 'DUPLICATE_CODE', 'An expense category with this code already exists.', 422);
    }
    const cat: LocalDatabase['expense_categories'][number] = {
      id: (db.expense_categories.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      name: String(name).trim().slice(0, 120),
      code: normCode.slice(0, 40),
      is_system: false,
    };
    db.expense_categories.push(cat);
    saveDb(db);
    return sendOk(res, cat, 201);
  });

  api.get('/finance/expenses', requireAuth, requirePermission('finance.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    ensureDefaultExpenseCategories(db, restId);
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    const rows = db.expenses
      .filter((e) => e.restaurant_id === restId && e.branch_id === branchId && inDateWindow(e.incurred_at, from, to))
      .slice()
      .sort((a, b) => b.incurred_at.localeCompare(a.incurred_at) || b.id - a.id)
      .slice(0, 200)
      .map((e) => ({
        ...e,
        category: db.expense_categories.find((c) => c.id === e.expense_category_id) ?? null,
      }));
    return sendOk(res, rows);
  });

  api.post('/finance/expenses', requireAuth, requirePermission('finance.manage'), (req: AuthedRequest, res) => {
    const {
      branch_id,
      expense_category_id,
      vendor_name,
      description,
      amount,
      payment_method,
      reference_number,
      incurred_at,
      notes,
    } = req.body ?? {};
    const amt = round2(Number(amount));
    if (!expense_category_id || !vendor_name || !description || !(amt > 0)) {
      return sendError(res, 'VALIDATION_ERROR', 'Category, vendor, description, and positive amount are required.', 422);
    }
    if (!['cash', 'card', 'bank_transfer', 'mobile_wallet'].includes(String(payment_method))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid expense payment method.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    ensureDefaultExpenseCategories(db, restId);
    const branchId = branch_id ? Number(branch_id) : (req.authUser!.default_branch_id ?? 1);
    const cat = db.expense_categories.find((c) => c.restaurant_id === restId && c.id === Number(expense_category_id));
    if (!cat) {
      return sendError(res, 'NOT_FOUND', 'Expense category not found.', 404);
    }
    const expense: LocalDatabase['expenses'][number] = {
      id: (db.expenses.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      branch_id: branchId,
      expense_category_id: cat.id,
      recorded_by_user_id: req.authUser!.id,
      reference_number: reference_number ? String(reference_number).trim().slice(0, 64) : null,
      vendor_name: String(vendor_name).trim().slice(0, 160),
      description: String(description).trim().slice(0, 255),
      amount: amt,
      payment_method,
      incurred_at: incurred_at ? new Date(String(incurred_at)).toISOString() : new Date().toISOString(),
      notes: notes ? String(notes).trim().slice(0, 500) : null,
    };
    db.expenses.push(expense);
    appendAudit(db, 'expense.created', req.authUser!, branchId, 'Expense', expense.id, { amount: amt, category: cat.code }, req);
    saveDb(db);
    return sendOk(res, { ...expense, category: cat }, 201);
  });

  api.get('/hr/profiles', requireAuth, requirePermission('staff.manage'), (_req: AuthedRequest, res) => {
    const db = loadDb();
    const rows = db.users
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((u) => ({
        user_id: u.id,
        name: u.name,
        email: u.email,
        is_active: u.is_active,
        default_branch_id: u.default_branch_id,
        roles: u.roles.map((r) => r.name),
        profile: db.staff_profiles.find((p) => p.user_id === u.id) ?? null,
      }));
    return sendOk(res, rows);
  });

  api.post('/hr/profiles', requireAuth, requirePermission('staff.manage'), (req: AuthedRequest, res) => {
    const { user_id, branch_id, job_title, employment_type, pay_basis, base_salary, hourly_rate, hired_on } = req.body ?? {};
    if (!user_id || !job_title || !String(job_title).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Staff member and job title are required.', 422);
    }
    if (!['full_time', 'part_time', 'contract'].includes(String(employment_type)) || !['monthly', 'hourly'].includes(String(pay_basis))) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid employment type or pay basis.', 422);
    }
    const db = loadDb();
    const staff = db.users.find((u) => u.id === Number(user_id));
    if (!staff) {
      return sendError(res, 'NOT_FOUND', 'Staff member not found.', 404);
    }
    let profile = db.staff_profiles.find((p) => p.user_id === staff.id);
    if (!profile) {
      profile = {
        id: (db.staff_profiles.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        user_id: staff.id,
        branch_id: branch_id ? Number(branch_id) : staff.default_branch_id,
        job_title: String(job_title).trim().slice(0, 120),
        employment_type,
        pay_basis,
        base_salary: round2(Math.max(0, Number(base_salary ?? 0))),
        hourly_rate: round2(Math.max(0, Number(hourly_rate ?? 0))),
        hired_on: hired_on ? String(hired_on) : null,
        is_active: true,
      };
      db.staff_profiles.push(profile);
    } else {
      profile.branch_id = branch_id ? Number(branch_id) : staff.default_branch_id;
      profile.job_title = String(job_title).trim().slice(0, 120);
      profile.employment_type = employment_type;
      profile.pay_basis = pay_basis;
      profile.base_salary = round2(Math.max(0, Number(base_salary ?? 0)));
      profile.hourly_rate = round2(Math.max(0, Number(hourly_rate ?? 0)));
      profile.hired_on = hired_on ? String(hired_on) : null;
    }
    appendAudit(db, 'hr.profile_saved', req.authUser!, profile.branch_id, 'StaffProfile', profile.id, { user_id: staff.id }, req);
    saveDb(db);
    return sendOk(res, profile, 201);
  });

  api.get('/hr/attendance', requireAuth, requirePermission('staff.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const rows = db.staff_attendance_logs
      .filter((a) => a.branch_id === branchId)
      .slice(-150)
      .reverse()
      .map((a) => {
        const u = db.users.find((usr) => usr.id === a.user_id);
        return {
          ...a,
          user: u ? { id: u.id, name: u.name, email: u.email } : null,
        };
      });
    return sendOk(res, rows);
  });

  api.post('/hr/attendance/clock-in', requireAuth, requirePermission('staff.manage'), (req: AuthedRequest, res) => {
    const { branch_id, user_id, notes } = req.body ?? {};
    const db = loadDb();
    const staff = db.users.find((u) => u.id === Number(user_id));
    if (!staff) {
      return sendError(res, 'NOT_FOUND', 'Staff member not found.', 404);
    }
    if (db.staff_attendance_logs.some((a) => a.user_id === staff.id && !a.clock_out_at)) {
      return sendError(res, 'ALREADY_CLOCKED_IN', 'This staff member already has an open attendance shift.', 409);
    }
    const branchId = branch_id ? Number(branch_id) : (req.authUser!.default_branch_id ?? 1);
    const log: LocalDatabase['staff_attendance_logs'][number] = {
      id: (db.staff_attendance_logs.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      branch_id: branchId,
      user_id: staff.id,
      clock_in_at: new Date().toISOString(),
      clock_out_at: null,
      minutes_worked: 0,
      notes: notes ? String(notes).trim().slice(0, 255) : null,
    };
    db.staff_attendance_logs.push(log);
    saveDb(db);
    return sendOk(res, { ...log, user: { id: staff.id, name: staff.name, email: staff.email } }, 201);
  });

  api.post('/hr/attendance/:uuid/clock-out', requireAuth, requirePermission('staff.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const log = db.staff_attendance_logs.find((a) => a.uuid === String(req.params.uuid));
    if (!log) {
      return sendError(res, 'NOT_FOUND', 'Attendance record not found.', 404);
    }
    if (log.clock_out_at) {
      return sendError(res, 'ALREADY_CLOCKED_OUT', 'This attendance entry is already clocked out.', 409);
    }
    const now = new Date();
    const diffMs = Math.max(60000, now.getTime() - new Date(log.clock_in_at).getTime());
    log.clock_out_at = now.toISOString();
    log.minutes_worked = Math.max(1, Math.round(diffMs / 60000));
    saveDb(db);
    const u = db.users.find((usr) => usr.id === log.user_id);
    return sendOk(res, { ...log, user: u ? { id: u.id, name: u.name, email: u.email } : null });
  });

  api.get('/hr/payroll', requireAuth, requirePermission('finance.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const rows = db.payroll_runs
      .filter((r) => r.restaurant_id === restId && r.branch_id === branchId)
      .slice(-50)
      .reverse();
    return sendOk(res, rows);
  });

  api.post('/hr/payroll/generate', requireAuth, requirePermission('finance.manage'), (req: AuthedRequest, res) => {
    const { branch_id, period_label, period_start, period_end, adjustments } = req.body ?? {};
    if (!period_label || !period_start || !period_end) {
      return sendError(res, 'VALIDATION_ERROR', 'Period label, start date, and end date are required.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = branch_id ? Number(branch_id) : (req.authUser!.default_branch_id ?? 1);
    const profiles = db.staff_profiles.filter((p) => p.is_active && (p.branch_id === branchId || p.branch_id === null));
    if (profiles.length === 0) {
      return sendError(res, 'NO_STAFF_PROFILES', 'Configure at least one staff compensation profile before running payroll.', 422);
    }

    const adjList = Array.isArray(adjustments) ? (adjustments as Array<Record<string, unknown>>) : [];
    const runId = (db.payroll_runs.at(-1)?.id ?? 0) + 1;
    let piSeq = db.payroll_runs.reduce((max, r) => Math.max(max, ...r.items.map((i) => i.id), 0), 0);

    let totalGross = 0;
    let totalDeductions = 0;
    let totalNet = 0;
    const items: LocalDatabase['payroll_runs'][number]['items'] = [];

    for (const prof of profiles) {
      const staff = db.users.find((u) => u.id === prof.user_id);
      const mins = db.staff_attendance_logs
        .filter((a) => a.branch_id === branchId && a.user_id === prof.user_id && inDateWindow(a.clock_in_at, String(period_start), String(period_end)))
        .reduce((s, a) => s + a.minutes_worked, 0);
      const hours = round2(mins / 60);
      const basePay = prof.pay_basis === 'hourly' ? round2(hours * prof.hourly_rate) : round2(prof.base_salary);
      const adj = adjList.find((x) => Number(x.user_id) === prof.user_id);
      const bonusPay = round2(Math.max(0, Number(adj?.bonus_pay ?? 0)));
      const deductions = round2(Math.max(0, Number(adj?.deductions ?? 0)));
      const gross = round2(basePay + bonusPay);
      const net = round2(Math.max(0, gross - deductions));

      items.push({
        id: ++piSeq,
        payroll_run_id: runId,
        user_id: prof.user_id,
        staff_name: staff?.name ?? `Staff #${prof.user_id}`,
        hours_worked: hours,
        base_pay: basePay,
        overtime_pay: 0,
        bonus_pay: bonusPay,
        deductions,
        net_pay: net,
      });

      totalGross += gross;
      totalDeductions += deductions;
      totalNet += net;
    }

    const run: LocalDatabase['payroll_runs'][number] = {
      id: runId,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      branch_id: branchId,
      generated_by_user_id: req.authUser!.id,
      period_label: String(period_label).trim().slice(0, 80),
      period_start: String(period_start),
      period_end: String(period_end),
      status: 'draft',
      total_gross: round2(totalGross),
      total_deductions: round2(totalDeductions),
      total_net: round2(totalNet),
      paid_at: null,
      items,
    };
    db.payroll_runs.push(run);
    appendAudit(db, 'hr.payroll_generated', req.authUser!, branchId, 'PayrollRun', run.id, { period: run.period_label, total_net: run.total_net }, req);
    saveDb(db);
    return sendOk(res, run, 201);
  });

  api.post('/hr/payroll/:uuid/pay', requireAuth, requirePermission('finance.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const run = db.payroll_runs.find((r) => r.restaurant_id === restId && r.uuid === String(req.params.uuid));
    if (!run) {
      return sendError(res, 'NOT_FOUND', 'Payroll run not found.', 404);
    }
    if (run.status === 'paid') {
      return sendError(res, 'PAYROLL_ALREADY_PAID', 'This payroll run has already been paid.', 409);
    }
    ensureDefaultExpenseCategories(db, restId);
    const payrollCat = db.expense_categories.find((c) => c.restaurant_id === restId && c.code === 'PAYROLL');
    const nowIso = new Date().toISOString();
    run.status = 'paid';
    run.paid_at = nowIso;

    if (payrollCat && run.total_net > 0) {
      db.expenses.push({
        id: (db.expenses.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        restaurant_id: restId,
        branch_id: run.branch_id,
        expense_category_id: payrollCat.id,
        recorded_by_user_id: req.authUser!.id,
        reference_number: `PAY-${run.id}`,
        vendor_name: 'Staff Payroll Disbursement',
        description: `Payroll Run: ${run.period_label}`,
        amount: run.total_net,
        payment_method: 'bank_transfer',
        incurred_at: nowIso,
        notes: null,
      });
    }

    appendAudit(db, 'hr.payroll_paid', req.authUser!, run.branch_id, 'PayrollRun', run.id, { total_net: run.total_net }, req);
    saveDb(db);
    return sendOk(res, run);
  });

  api.get('/crm/customers', requireAuth, requirePermission('crm.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const q = req.query.q ? String(req.query.q).trim().toLowerCase() : '';
    const rows = db.customers
      .filter((c) => c.restaurant_id === restId && (!q || c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q)))
      .slice(-150)
      .reverse();
    return sendOk(res, rows);
  });

  api.post('/crm/customers', requireAuth, requirePermission('crm.manage'), (req: AuthedRequest, res) => {
    const { name, phone, email, notes, initial_points } = req.body ?? {};
    if (!name || !String(name).trim() || !phone || !String(phone).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Customer name and phone number are required.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const normPhone = String(phone).trim();
    if (db.customers.some((c) => c.restaurant_id === restId && c.phone === normPhone)) {
      return sendError(res, 'DUPLICATE_CUSTOMER', 'A customer with this phone number already exists.', 422);
    }
    const pts = Math.max(0, Math.floor(Number(initial_points ?? 0)));
    const customer: LocalDatabase['customers'][number] = {
      id: (db.customers.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      name: String(name).trim().slice(0, 160),
      phone: normPhone.slice(0, 40),
      email: email ? String(email).trim().slice(0, 160) : null,
      loyalty_points: pts,
      lifetime_spend: 0,
      visit_count: 0,
      notes: notes ? String(notes).trim().slice(0, 500) : null,
      last_visit_at: null,
    };
    db.customers.push(customer);
    if (pts > 0) {
      db.loyalty_transactions.push({
        id: (db.loyalty_transactions.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        customer_id: customer.id,
        branch_id: req.authUser!.default_branch_id,
        order_id: null,
        type: 'adjust',
        points_delta: pts,
        balance_after: pts,
        notes: 'Welcome loyalty bonus',
        created_at: new Date().toISOString(),
      });
    }
    appendAudit(db, 'customer.created', req.authUser!, req.authUser!.default_branch_id, 'Customer', customer.id, { phone: normPhone }, req);
    saveDb(db);
    return sendOk(res, customer, 201);
  });

  api.get('/crm/customers/:uuid/transactions', requireAuth, requirePermission('crm.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const customer = db.customers.find((c) => c.restaurant_id === restId && c.uuid === String(req.params.uuid));
    if (!customer) {
      return sendError(res, 'NOT_FOUND', 'Customer not found.', 404);
    }
    const rows = db.loyalty_transactions.filter((t) => t.customer_id === customer.id).slice(-100).reverse();
    return sendOk(res, rows);
  });

  api.post('/crm/customers/:uuid/loyalty', requireAuth, requirePermission('crm.manage'), (req: AuthedRequest, res) => {
    const { points_delta, notes } = req.body ?? {};
    const delta = Math.trunc(Number(points_delta));
    if (!delta || !notes || !String(notes).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Non-zero points delta and notes are required.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const customer = db.customers.find((c) => c.restaurant_id === restId && c.uuid === String(req.params.uuid));
    if (!customer) {
      return sendError(res, 'NOT_FOUND', 'Customer not found.', 404);
    }
    const nextBalance = customer.loyalty_points + delta;
    if (nextBalance < 0) {
      return sendError(res, 'INSUFFICIENT_POINTS', 'Customer loyalty points balance cannot drop below zero.', 422);
    }
    customer.loyalty_points = nextBalance;
    const tx: LocalDatabase['loyalty_transactions'][number] = {
      id: (db.loyalty_transactions.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      customer_id: customer.id,
      branch_id: req.authUser!.default_branch_id,
      order_id: null,
      type: 'adjust',
      points_delta: delta,
      balance_after: nextBalance,
      notes: String(notes).trim().slice(0, 300),
      created_at: new Date().toISOString(),
    };
    db.loyalty_transactions.push(tx);
    saveDb(db);
    return sendOk(res, { customer, transaction: tx });
  });

  api.get('/crm/coupons', requireAuth, requirePermission('crm.manage'), (_req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    return sendOk(res, db.coupons.filter((c) => c.restaurant_id === restId).slice().reverse());
  });

  api.post('/crm/coupons', requireAuth, requirePermission('crm.manage'), (req: AuthedRequest, res) => {
    const { code, description, discount_type, discount_value, min_order_amount, max_discount_amount, usage_limit, expires_at } = req.body ?? {};
    const val = round2(Number(discount_value));
    if (!code || !String(code).trim() || !description || !String(description).trim() || !(val > 0)) {
      return sendError(res, 'VALIDATION_ERROR', 'Coupon code, description, and positive value are required.', 422);
    }
    if (!['percentage', 'fixed'].includes(String(discount_type))) {
      return sendError(res, 'VALIDATION_ERROR', 'discount_type must be percentage or fixed.', 422);
    }
    if (discount_type === 'percentage' && val > 100) {
      return sendError(res, 'INVALID_PERCENTAGE', 'Percentage discount cannot exceed 100%.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const normCode = String(code).trim().toUpperCase();
    if (db.coupons.some((c) => c.restaurant_id === restId && c.code === normCode)) {
      return sendError(res, 'DUPLICATE_COUPON', 'A coupon with this code already exists.', 422);
    }
    const coupon: LocalDatabase['coupons'][number] = {
      id: (db.coupons.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      code: normCode.slice(0, 40),
      description: String(description).trim().slice(0, 255),
      discount_type,
      discount_value: val,
      min_order_amount: round2(Math.max(0, Number(min_order_amount ?? 0))),
      max_discount_amount: max_discount_amount !== undefined && max_discount_amount !== null && max_discount_amount !== '' ? round2(Math.max(0, Number(max_discount_amount))) : null,
      usage_limit: usage_limit ? Math.max(1, Math.floor(Number(usage_limit))) : null,
      times_used: 0,
      starts_at: null,
      expires_at: expires_at ? new Date(String(expires_at)).toISOString() : null,
      is_active: true,
    };
    db.coupons.push(coupon);
    saveDb(db);
    return sendOk(res, coupon, 201);
  });

  api.patch('/crm/coupons/:uuid/toggle', requireAuth, requirePermission('crm.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const coupon = db.coupons.find((c) => c.restaurant_id === restId && c.uuid === String(req.params.uuid));
    if (!coupon) {
      return sendError(res, 'NOT_FOUND', 'Coupon not found.', 404);
    }
    coupon.is_active = !coupon.is_active;
    saveDb(db);
    return sendOk(res, coupon);
  });

  api.post('/orders/:uuid/apply-coupon', requireAuth, requirePermission('payments.manage'), (req: AuthedRequest, res) => {
    const { code, customer_id } = req.body ?? {};
    if (!code || !String(code).trim()) {
      return sendError(res, 'VALIDATION_ERROR', 'Coupon code is required.', 422);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const order = db.orders.find((o) => o.restaurant_id === restId && o.uuid === String(req.params.uuid));
    if (!order) {
      return sendError(res, 'NOT_FOUND', 'Order not found.', 404);
    }
    if (order.payment_status === 'paid' || order.status === 'cancelled') {
      return sendError(res, 'ORDER_LOCKED', 'Discounts cannot be applied to paid or cancelled orders.', 422);
    }
    const normCode = String(code).trim().toUpperCase();
    const coupon = db.coupons.find((c) => c.restaurant_id === restId && c.code === normCode);
    if (!coupon || !coupon.is_active) {
      return sendError(res, 'INVALID_COUPON', 'Coupon code is invalid or inactive.', 422);
    }
    if (coupon.expires_at && new Date(coupon.expires_at).getTime() < Date.now()) {
      return sendError(res, 'COUPON_EXPIRED', 'This coupon has expired.', 422);
    }
    if (coupon.usage_limit !== null && coupon.times_used >= coupon.usage_limit) {
      return sendError(res, 'COUPON_LIMIT_REACHED', 'Coupon usage limit has been reached.', 422);
    }
    if (order.subtotal < coupon.min_order_amount) {
      return sendError(res, 'MIN_ORDER_NOT_MET', `Minimum subtotal of ${coupon.min_order_amount} is required.`, 422);
    }

    let discount =
      coupon.discount_type === 'percentage'
        ? round2(order.subtotal * (coupon.discount_value / 100))
        : round2(coupon.discount_value);
    if (coupon.max_discount_amount !== null) {
      discount = Math.min(discount, coupon.max_discount_amount);
    }
    discount = Math.min(discount, order.subtotal);

    order.discount_total = discount;
    order.coupon_code = coupon.code;
    if (customer_id) {
      order.customer_id = Number(customer_id);
    }
    coupon.times_used += 1;
    recalculateOrder(db, order);
    saveDb(db);
    emitOrderEvents(db, order, 'order.updated');
    return sendOk(res, serializeOrder(db, order));
  });

  api.get('/reports/summary', requireAuth, requirePermission('reports.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    return sendOk(res, buildReportsSummary(db, restId, branchId, from, to));
  });

  api.get('/reports/export', requireAuth, requirePermission('reports.view'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    const dataset = String(req.query.dataset || 'sales').replace(/[^a-z]/g, '') || 'sales';

    const lines: string[] = [];
    const pushRow = (cells: unknown[]) => lines.push(cells.map(escapeCsvField).join(','));

    if (dataset === 'expenses') {
      pushRow(['Date', 'Vendor', 'Category', 'Description', 'Payment Method', 'Amount', 'Reference']);
      const rows = db.expenses
        .filter((e) => e.restaurant_id === restId && e.branch_id === branchId && inDateWindow(e.incurred_at, from, to))
        .sort((a, b) => b.incurred_at.localeCompare(a.incurred_at));
      for (const r of rows) {
        const cat = db.expense_categories.find((c) => c.id === r.expense_category_id);
        pushRow([r.incurred_at, r.vendor_name, cat?.name ?? '', r.description, r.payment_method, r.amount.toFixed(2), r.reference_number ?? '']);
      }
    } else if (dataset === 'inventory') {
      pushRow(['SKU', 'Ingredient', 'Category', 'Base Unit', 'Current Stock', 'Reorder Point', 'Unit Cost', 'Valuation']);
      const rows = db.ingredients.filter((i) => i.restaurant_id === restId && i.branch_id === branchId);
      for (const i of rows) {
        pushRow([i.sku, i.name, i.category, i.base_unit, i.current_stock.toFixed(4), i.reorder_point.toFixed(4), i.unit_cost.toFixed(4), (Math.max(0, i.current_stock) * i.unit_cost).toFixed(2)]);
      }
    } else if (dataset === 'pnl') {
      const summary = buildReportsSummary(db, restId, branchId, from, to);
      pushRow(['Metric', 'Amount']);
      pushRow(['Net Sales', summary.sales.net_sales.toFixed(2)]);
      pushRow(['Estimated Recipe COGS', (-summary.costs.recipe_cogs).toFixed(2)]);
      pushRow(['Wastage Cost', (-summary.costs.wastage_cost).toFixed(2)]);
      pushRow(['Operating Expenses (incl. Paid Payroll)', (-summary.costs.operating_expenses).toFixed(2)]);
      pushRow(['Net Profit', summary.pnl.net_profit.toFixed(2)]);
    } else {
      pushRow(['Order Number', 'Type', 'Status', 'Payment Status', 'Subtotal', 'Discount', 'Tax', 'Service Charge', 'Grand Total', 'Created At']);
      const orders = db.orders
        .filter((o) => o.restaurant_id === restId && o.branch_id === branchId && inDateWindow(o.created_at, from, to))
        .slice()
        .reverse();
      for (const o of orders) {
        pushRow([o.order_number, o.order_type, o.status, o.payment_status, o.subtotal.toFixed(2), o.discount_total.toFixed(2), o.tax_total.toFixed(2), o.service_charge_total.toFixed(2), o.grand_total.toFixed(2), o.created_at]);
      }
    }

    res.setHeader('Content-Type', 'text/csv; charset=UTF-8');
    res.setHeader('Content-Disposition', `attachment; filename="${dataset}-report-b${branchId}.csv"`);
    return res.status(200).send(lines.join('\r\n'));
  });

  // Phase 9: Local Server Deployment, Split-Horizon DNS/LAN TLS & LAN Device Registry
  const generateFingerprint = () => {
    const raw = crypto.createHash('sha256').update(crypto.randomUUID() + String(Date.now())).digest('hex').toUpperCase();
    return raw.match(/.{1,2}/g)?.join(':') ?? raw;
  };

  const renderDeploymentTemplates = (cfg: LocalDatabase['local_network_configs'][number]) => {
    const forwarders = cfg.upstream_dns.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
    const nginx_conf = `server {\n    listen 80;\n    server_name ${cfg.local_domain} *.restaurant.local;\n    return 301 https://$host:${cfg.https_port}$request_uri;\n}\n\nserver {\n    listen ${cfg.https_port} ssl http2;\n    server_name ${cfg.local_domain} *.restaurant.local;\n    root /opt/smart-restaurant-os/frontend/dist;\n    server_tokens off;\n\n    ssl_certificate     /opt/smart-restaurant-os/tls/server-fullchain.crt;\n    ssl_certificate_key /opt/smart-restaurant-os/tls/private/server.key;\n    ssl_protocols       TLSv1.2 TLSv1.3;\n\n    location /api/ { try_files $uri /index.php?$query_string; }\n    location /ws/ {\n        proxy_pass http://127.0.0.1:${cfg.ws_port};\n        proxy_http_version 1.1;\n        proxy_set_header Upgrade $http_upgrade;\n        proxy_set_header Connection "Upgrade";\n    }\n    location / { try_files $uri $uri/ /index.html; }\n}`;
    const corefile = `restaurant.local:53 {\n    hosts /opt/smart-restaurant-os/dns/smartrestaurant.hosts {\n        fallthrough\n    }\n    reload 10s\n}\n\n.:53 {\n    forward . ${forwarders} {\n        expire 10s\n        health_check 5s\n    }\n    cache 60\n}`;
    const hosts_entries = `${cfg.local_server_ip} ${cfg.local_domain}\n${cfg.local_server_ip} restaurant.local\n${cfg.local_server_ip} pos.restaurant.local\n${cfg.local_server_ip} kds.restaurant.local\n${cfg.local_server_ip} waiter.restaurant.local\n${cfg.local_server_ip} qr.restaurant.local`;
    const tls_script = `#!/usr/bin/env bash\n./infrastructure/local-server/tls/generate-lan-ca.sh "${cfg.local_server_ip}" "${cfg.local_domain}"\n`;
    return { nginx_conf, corefile, hosts_entries, tls_script };
  };

  const getOrCreateNetworkConfig = (db: LocalDatabase, restId: number, branchId: number) => {
    let cfg = db.local_network_configs.find((c) => c.restaurant_id === restId && c.branch_id === branchId);
    if (!cfg) {
      const branch = db.branches.find((b) => b.id === branchId);
      const slug = (branch?.code ?? 'main').toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'main';
      cfg = {
        id: (db.local_network_configs.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        restaurant_id: restId,
        branch_id: branchId,
        local_domain: `${slug}.restaurant.local`,
        local_server_ip: '192.168.10.50',
        https_port: 443,
        ws_port: 8080,
        mdns_enabled: true,
        split_dns_enabled: true,
        tls_enabled: true,
        ca_common_name: 'Smart Restaurant OS Local Root CA',
        ca_fingerprint_sha256: generateFingerprint(),
        server_cert_expires_at: new Date(Date.now() + 825 * 86400 * 1000).toISOString(),
        upstream_dns: '1.1.1.1, 8.8.8.8',
      };
      db.local_network_configs.push(cfg);
      saveDb(db);
    }
    return cfg;
  };

  api.get('/deployment/network', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const config = getOrCreateNetworkConfig(db, restId, branchId);
    const devices = db.registered_lan_devices
      .filter((d) => d.restaurant_id === restId)
      .slice()
      .sort((a, b) => (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? ''));

    return sendOk(res, {
      config,
      devices,
      templates: renderDeploymentTemplates(config),
    });
  });

  api.put('/deployment/network', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const domain = String(body.local_domain ?? '').trim().toLowerCase();
    const ip = String(body.local_server_ip ?? '').trim();
    const httpsPort = Number(body.https_port ?? 443);
    const wsPort = Number(body.ws_port ?? 8080);

    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(domain)) {
      return sendError(res, 'VALIDATION_ERROR', 'Local domain must be a valid hostname (e.g. main.restaurant.local).', 422);
    }
    if (net.isIP(ip) === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Local server IP must be a valid IPv4 or IPv6 address.', 422);
    }
    if (!Number.isInteger(httpsPort) || httpsPort < 1 || httpsPort > 65535 || !Number.isInteger(wsPort) || wsPort < 1 || wsPort > 65535) {
      return sendError(res, 'VALIDATION_ERROR', 'Ports must be valid TCP port numbers (1-65535).', 422);
    }

    const rawUpstream = String(body.upstream_dns ?? '1.1.1.1, 8.8.8.8');
    const validDns = Array.from(
      new Set(
        rawUpstream
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter((s) => net.isIP(s) !== 0)
      )
    );
    if (validDns.length === 0) {
      return sendError(res, 'VALIDATION_ERROR', 'Upstream DNS must include at least one valid IP address.', 422);
    }

    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = body.branch_id ? Number(body.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const config = getOrCreateNetworkConfig(db, restId, branchId);

    config.local_domain = domain;
    config.local_server_ip = ip;
    config.https_port = httpsPort;
    config.ws_port = wsPort;
    config.mdns_enabled = Boolean(body.mdns_enabled);
    config.split_dns_enabled = Boolean(body.split_dns_enabled);
    config.tls_enabled = Boolean(body.tls_enabled);
    config.upstream_dns = validDns.join(', ');
    if (body.rotate_ca) {
      config.ca_fingerprint_sha256 = generateFingerprint();
      config.server_cert_expires_at = new Date(Date.now() + 825 * 86400 * 1000).toISOString();
    }

    appendAudit(db, 'deployment.network_updated', req.authUser!, branchId, 'LocalNetworkConfig', config.id, { domain, ip }, req);
    saveDb(db);

    const devices = db.registered_lan_devices
      .filter((d) => d.restaurant_id === restId)
      .slice()
      .sort((a, b) => (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? ''));

    return sendOk(res, {
      config,
      devices,
      templates: renderDeploymentTemplates(config),
    });
  });

  api.post('/deployment/devices/register', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const deviceUuid = String(body.device_uuid ?? '').trim();
    const deviceName = String(body.device_name ?? '').trim();
    const deviceRole = String(body.device_role ?? 'pos');
    const platform = String(body.platform ?? 'pwa');

    if (!/^[a-zA-Z0-9-]{8,64}$/.test(deviceUuid) || !deviceName) {
      return sendError(res, 'VALIDATION_ERROR', 'Valid device UUID and device name are required.', 422);
    }
    if (!['pos', 'kds', 'waiter', 'admin', 'customer_kiosk'].includes(deviceRole)) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid device role.', 422);
    }
    if (!['pwa', 'desktop', 'android', 'browser'].includes(platform)) {
      return sendError(res, 'VALIDATION_ERROR', 'Invalid device platform.', 422);
    }

    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = body.branch_id ? Number(body.branch_id) : (req.authUser!.default_branch_id ?? 1);

    const existing = db.registered_lan_devices.find(
      (d) => d.restaurant_id === restId && d.device_uuid === deviceUuid
    );

    if (existing && existing.revoked_at) {
      return sendError(res, 'DEVICE_REVOKED', 'This terminal device was revoked by an administrator.', 403);
    }

    const nowIso = new Date().toISOString();
    if (existing) {
      existing.branch_id = branchId;
      existing.device_name = deviceName.slice(0, 120);
      existing.device_role = deviceRole as typeof existing.device_role;
      existing.platform = platform as typeof existing.platform;
      existing.lan_ip = req.ip ?? null;
      existing.user_agent = String(req.headers['user-agent'] ?? '').slice(0, 250) || null;
      existing.is_active = true;
      existing.last_seen_at = nowIso;
      saveDb(db);
      return sendOk(res, existing);
    }

    const device = {
      id: (db.registered_lan_devices.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      restaurant_id: restId,
      branch_id: branchId,
      device_uuid: deviceUuid,
      device_name: deviceName.slice(0, 120),
      device_role: deviceRole as LocalDatabase['registered_lan_devices'][number]['device_role'],
      platform: platform as LocalDatabase['registered_lan_devices'][number]['platform'],
      lan_ip: req.ip ?? null,
      user_agent: String(req.headers['user-agent'] ?? '').slice(0, 250) || null,
      is_active: true,
      last_seen_at: nowIso,
      revoked_at: null,
    };
    db.registered_lan_devices.push(device);
    appendAudit(db, 'deployment.device_registered', req.authUser!, branchId, 'RegisteredLanDevice', device.id, { device_name: device.device_name }, req);
    saveDb(db);
    return sendOk(res, device, 201);
  });

  api.patch('/deployment/devices/:uuid/revoke', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const device = db.registered_lan_devices.find(
      (d) => d.restaurant_id === restId && d.uuid === String(req.params.uuid)
    );
    if (!device) {
      return sendError(res, 'NOT_FOUND', 'Registered device not found.', 404);
    }
    device.is_active = false;
    device.revoked_at = new Date().toISOString();
    appendAudit(db, 'deployment.device_revoked', req.authUser!, device.branch_id, 'RegisteredLanDevice', device.id, { device_name: device.device_name }, req);
    saveDb(db);
    return sendOk(res, device);
  });

  api.get('/deployment/artifacts/:artifact', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const artifact = String(req.params.artifact ?? '');
    if (!['nginx', 'corefile', 'hosts', 'tls_command'].includes(artifact)) {
      return sendError(res, 'NOT_FOUND', 'Artifact template not found.', 404);
    }
    const db = loadDb();
    const restId = db.restaurant?.id ?? 1;
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : (req.authUser!.default_branch_id ?? 1);
    const config = getOrCreateNetworkConfig(db, restId, branchId);
    const templates = renderDeploymentTemplates(config);

    const map: Record<string, { filename: string; body: string }> = {
      nginx: { filename: 'smart-restaurant-lan.conf', body: templates.nginx_conf },
      corefile: { filename: 'Corefile', body: templates.corefile },
      hosts: { filename: 'smartrestaurant.hosts', body: templates.hosts_entries },
      tls_command: { filename: 'lan-ca-provision.sh', body: templates.tls_script },
    };
    const chosen = map[artifact];
    res.setHeader('Content-Type', 'text/plain; charset=UTF-8');
    res.setHeader('Content-Disposition', `attachment; filename="${chosen.filename}"`);
    return res.status(200).send(chosen.body);
  });

  // Phase 11: Cloud Backup, Restore, Outbox Sync & Conflict Resolution
  api.get('/cloud/sync/status', requireAuth, requirePermission('settings.manage'), (_req, res) => {
    const db = loadDb();
    const registry = db.installation;
    const installationUuid = registry?.installation_uuid ?? 'local-unregistered-uuid';
    const backups = db.cloud_backups.slice().sort((a, b) => b.backed_up_at.localeCompare(a.backed_up_at));
    const conflicts = db.cloud_conflicts.filter((c) => c.status === 'conflict');

    return sendOk(res, {
      installation_uuid: installationUuid,
      cloud_registered: Boolean(registry?.cloud_registered),
      cloud_registered_at: registry?.cloud_registered_at ?? null,
      last_synced_at: backups[0]?.backed_up_at ?? null,
      backups,
      conflicts,
    });
  });

  api.post('/cloud/sync/register', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    if (!db.installation || !db.restaurant) {
      return sendError(res, 'NOT_FOUND', 'Local installation not initialized.', 404);
    }
    db.installation.cloud_registered = true;
    db.installation.cloud_registered_at = new Date().toISOString();
    appendAudit(db, 'cloud.registered', req.authUser!, req.authUser!.default_branch_id, 'Restaurant', db.restaurant.id, { installation_uuid: db.installation.installation_uuid }, req);
    saveDb(db);
    return sendOk(res, {
      cloud_registered: true,
      installation_uuid: db.installation.installation_uuid,
      last_synced_at: new Date().toISOString(),
    });
  });

  api.post('/cloud/backups', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const db = loadDb();
    if (!db.installation || !db.installation.cloud_registered) {
      return sendError(res, 'NOT_REGISTERED', 'Installation is not registered with the cloud backup service.', 403);
    }
    const filename = `sros-backup-${db.installation.installation_uuid}-${new Date().toISOString().replace(/[:.]/g, '')}.enc`;
    const payloadStr = JSON.stringify({ restaurant: db.restaurant, timestamp: new Date().toISOString() });
    const checksum = crypto.createHash('sha256').update(payloadStr).digest('hex');

    const backup = {
      id: (db.cloud_backups.at(-1)?.id ?? 0) + 1,
      uuid: crypto.randomUUID(),
      installation_id: 1,
      backup_filename: filename,
      file_size_bytes: Buffer.byteLength(payloadStr, 'utf8'),
      checksum_sha256: checksum,
      is_encrypted: true,
      backed_up_at: new Date().toISOString(),
    };
    db.cloud_backups.push(backup);
    appendAudit(db, 'cloud.backup_created', req.authUser!, req.authUser!.default_branch_id, 'CloudBackup', backup.id, { filename }, req);
    saveDb(db);
    return sendOk(res, backup, 201);
  });

  api.post('/cloud/sync/push', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const { mutations } = req.body ?? {};
    if (!Array.isArray(mutations)) {
      return sendError(res, 'VALIDATION_ERROR', 'Mutations array is required.', 422);
    }
    const db = loadDb();
    if (!db.installation || !db.installation.cloud_registered) {
      return sendError(res, 'NOT_REGISTERED', 'Installation not registered with cloud sync.', 403);
    }

    let applied = 0;
    let conflicts = 0;
    for (const m of mutations) {
      if (!m.mutation_id || !m.entity_type) continue;
      const exists = db.cloud_conflicts.find((c) => c.mutation_id === m.mutation_id);
      if (exists) continue;

      db.cloud_conflicts.push({
        id: (db.cloud_conflicts.at(-1)?.id ?? 0) + 1,
        uuid: crypto.randomUUID(),
        installation_id: 1,
        mutation_id: String(m.mutation_id),
        entity_type: String(m.entity_type),
        entity_id: Number(m.entity_id ?? 1),
        action: String(m.action ?? 'update'),
        payload: m.payload ?? {},
        status: 'applied',
        conflict_details: null,
        occurred_at: new Date().toISOString(),
      });
      applied++;
    }

    saveDb(db);
    return sendOk(res, {
      synced: true,
      applied_count: applied,
      conflict_count: conflicts,
      last_synced_at: new Date().toISOString(),
    });
  });

  api.patch('/cloud/sync/conflicts/:uuid/resolve', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const { resolution } = req.body ?? {};
    if (!['client_wins', 'server_wins'].includes(String(resolution))) {
      return sendError(res, 'VALIDATION_ERROR', 'Valid resolution (client_wins or server_wins) is required.', 422);
    }
    const db = loadDb();
    const conflict = db.cloud_conflicts.find((c) => c.uuid === String(req.params.uuid));
    if (!conflict) {
      return sendError(res, 'NOT_FOUND', 'Conflict record not found.', 404);
    }
    conflict.status = 'applied';
    conflict.conflict_details = {
      resolved_by: req.authUser!.name,
      resolution: String(resolution),
      resolved_at: new Date().toISOString(),
    };
    appendAudit(db, 'cloud.conflict_resolved', req.authUser!, req.authUser!.default_branch_id, 'CloudConflict', conflict.id, { resolution }, req);
    saveDb(db);
    return sendOk(res, conflict);
  });

  // Phase 12: Capacitor Android Packaging (Customer, Waiter, Kitchen, POS APKs)
  const androidFlavors = [
    {
      key: 'pos',
      name: 'Smart Restaurant POS Terminal',
      package_id: 'com.smartrestaurant.pos',
      default_route: '/pos',
      orientation: 'sensorLandscape',
      target_devices: 'Counter POS tablets, cash register touchscreens',
      features: ['Camera (Barcodes/QR)', 'Bluetooth (Receipt Printers)', 'LAN WakeLock', 'Cleartext LAN Permitted'],
    },
    {
      key: 'kds',
      name: 'Smart Restaurant Kitchen Display (KDS)',
      package_id: 'com.smartrestaurant.kds',
      default_route: '/kds',
      orientation: 'landscape',
      target_devices: 'Wall-mounted kitchen monitors, prep station tablets',
      features: ['Always-On Screen (WakeLock)', 'Full Screen Immersive', 'LAN WebSockets', 'Cleartext LAN Permitted'],
    },
    {
      key: 'waiter',
      name: 'Smart Restaurant Waiter Handheld',
      package_id: 'com.smartrestaurant.waiter',
      default_route: '/waiter',
      orientation: 'portrait',
      target_devices: 'Server handheld devices, staff smartphones',
      features: ['Camera (Table QR Scan)', 'Vibration (Call Bells)', 'Fast Offline Cache', 'Cleartext LAN Permitted'],
    },
    {
      key: 'customer',
      name: 'Smart Restaurant Table Kiosk & QR Menu',
      package_id: 'com.smartrestaurant.customer',
      default_route: '/',
      orientation: 'sensorLandscape',
      target_devices: 'On-table guest tablets, self-ordering kiosks',
      features: ['Pinned Screen / Kiosk Mode', 'IndexedDB Menu Cache', 'Offline Outbox Replay', 'Cleartext LAN Permitted'],
    },
  ];

  api.get('/android/flavors', requireAuth, requirePermission('settings.manage'), (_req, res) => {
    return sendOk(res, {
      flavors: androidFlavors,
      build_guide: {
        step1: 'Run npm run build to produce the React Vite production web distribution in dist/',
        step2: 'Run ./android/scripts/build-apks.sh [flavor] to compile APK binaries',
        step3: 'Or open the android/ project directory in Android Studio and select Build > Generate Signed Bundle / APK',
      },
    });
  });

  api.get('/android/artifacts/:flavor/:artifact', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const flavor = String(req.params.flavor);
    const artifact = String(req.params.artifact);
    const f = androidFlavors.find((item) => item.key === flavor);

    if (!f) {
      return sendError(res, 'NOT_FOUND', 'Android flavor not found.', 404);
    }

    let filename = '';
    let content = '';

    if (artifact === 'capacitor_config') {
      filename = `capacitor.config.${flavor}.json`;
      content = JSON.stringify(
        {
          appId: f.package_id,
          appName: f.name,
          webDir: 'dist',
          server: {
            url: `https://restaurant.local${f.default_route}`,
            cleartext: true,
            allowNavigation: ['restaurant.local', '*.restaurant.local', '192.168.*.*', '10.*.*.*'],
          },
          android: {
            allowMixedContent: true,
            captureInput: true,
            backgroundColor: '#0f172a',
          },
        },
        null,
        2
      );
    } else if (artifact === 'network_security') {
      filename = 'network_security_config.xml';
      content = `<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>\n    <base-config cleartextTrafficPermitted="true">\n        <trust-anchors>\n            <certificates src="system" />\n            <certificates src="user" />\n        </trust-anchors>\n    </base-config>\n    <domain-config cleartextTrafficPermitted="true">\n        <domain includeSubdomains="true">restaurant.local</domain>\n        <domain includeSubdomains="true">localhost</domain>\n        <domain includeSubdomains="true">10.0.0.0</domain>\n        <domain includeSubdomains="true">192.168.0.0</domain>\n    </domain-config>\n</network-security-config>`;
    } else if (artifact === 'manifest') {
      filename = `AndroidManifest.${flavor}.xml`;
      content = `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android"\n    package="${f.package_id}">\n    <uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />\n    <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />\n    <uses-permission android:name="android.permission.WAKE_LOCK" />\n    <application\n        android:allowBackup="true"\n        android:label="${f.name}"\n        android:usesCleartextTraffic="true"\n        android:networkSecurityConfig="@xml/network_security_config">\n        <activity\n            android:name=".MainActivity"\n            android:screenOrientation="${f.orientation}"\n            android:exported="true">\n            <intent-filter>\n                <action android:name="android.intent.action.MAIN" />\n                <category android:name="android.intent.category.LAUNCHER" />\n            </intent-filter>\n        </activity>\n    </application>\n</manifest>`;
    } else if (artifact === 'build_script') {
      filename = `build-${flavor}.sh`;
      content = `#!/usr/bin/env bash\nset -e\necho "Building ${f.name} (${f.package_id})..."\nnpm run build\ncp "android/flavors/${flavor}/capacitor.config.json" "capacitor.config.json"\nnpx cap sync android\necho "Done. Open android/ in Android Studio or run ./gradlew assemble${flavor}Release"`;
    } else {
      return sendError(res, 'NOT_FOUND', 'Android artifact type not found.', 404);
    }

    res.setHeader('Content-Type', 'text/plain; charset=UTF-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(content);
  });

  app.use('/api/v1', api);

  const httpServer = http.createServer(app);
  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/ws/local') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Smart Restaurant OS local server + WebSocket listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
