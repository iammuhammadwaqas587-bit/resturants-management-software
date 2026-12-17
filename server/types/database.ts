export interface CompanyRecord {
  id: number;
  uuid: string;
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

export interface PermissionRecord {
  key: string;
  group: string;
  description: string;
}

export interface RoleRecord {
  id: number;
  uuid: string;
  slug: string;
  name: string;
  description: string;
  is_system: boolean;
  permission_keys: string[];
}

export interface StoredUser {
  id: number;
  uuid: string;
  company_id?: number;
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

export interface StoredSession {
  token_hash: string;
  user_id: number;
  device_name: string;
  created_at: string;
  expires_at?: string;
}

export interface StoredAuditLog {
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

export interface LocalDatabase {
  installation: {
    installation_uuid: string;
    company_id?: number;
    company_uuid?: string | null;
    restaurant_uuid?: string | null;
    branch_uuid?: string | null;
    deployment_mode?: 'standalone' | 'branch_connected';
    app_version: string;
    setup_completed: boolean;
    setup_completed_at: string | null;
    cloud_registered: boolean;
    cloud_registered_at: string | null;
  } | null;
  company: CompanyRecord | null;
  restaurant: {
    id: number;
    uuid: string;
    company_id?: number;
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
    company_id?: number;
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
