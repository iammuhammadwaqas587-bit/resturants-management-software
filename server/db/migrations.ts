import type { DatabaseSync } from 'node:sqlite';

export interface SqliteMigration {
  version: string;
  description: string;
  sql: string;
}

export const MIGRATIONS: SqliteMigration[] = [
  {
    version: '001_initial_core_schema',
    description: 'Create normalized relational SQLite tables for Smart Restaurant OS local server',
    sql: `
      CREATE TABLE IF NOT EXISTS companies (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        legal_name TEXT,
        code TEXT NOT NULL,
        country_code TEXT NOT NULL DEFAULT 'US',
        currency_code TEXT NOT NULL DEFAULT 'USD',
        timezone TEXT NOT NULL DEFAULT 'UTC',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS installation_metadata (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        installation_uuid TEXT NOT NULL UNIQUE,
        company_id INTEGER,
        company_uuid TEXT,
        restaurant_uuid TEXT,
        branch_uuid TEXT,
        deployment_mode TEXT NOT NULL DEFAULT 'standalone',
        app_version TEXT NOT NULL DEFAULT '1.0.0',
        setup_completed INTEGER NOT NULL DEFAULT 0,
        setup_completed_at TEXT,
        cloud_registered INTEGER NOT NULL DEFAULT 0,
        cloud_registered_at TEXT,
        FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS restaurants (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        company_id INTEGER,
        name TEXT NOT NULL,
        legal_name TEXT,
        logo_data_url TEXT,
        address_line_1 TEXT NOT NULL,
        city TEXT NOT NULL,
        country_code TEXT NOT NULL DEFAULT 'US',
        phone TEXT NOT NULL,
        email TEXT,
        currency_code TEXT NOT NULL DEFAULT 'USD',
        currency_symbol TEXT NOT NULL DEFAULT '$',
        timezone TEXT NOT NULL DEFAULT 'UTC',
        default_tax_rate REAL NOT NULL DEFAULT 0,
        tax_inclusive INTEGER NOT NULL DEFAULT 0,
        service_charge_rate REAL NOT NULL DEFAULT 0,
        settings_json TEXT NOT NULL,
        FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS branches (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        company_id INTEGER,
        restaurant_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        address TEXT,
        phone TEXT,
        timezone TEXT,
        is_primary INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL,
        FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS floors (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 1,
        is_active INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS restaurant_tables (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        floor_id INTEGER NOT NULL,
        table_number TEXT NOT NULL,
        name TEXT NOT NULL,
        capacity INTEGER NOT NULL DEFAULT 4,
        status TEXT NOT NULL DEFAULT 'available',
        merged_group_uuid TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        qr_token TEXT NOT NULL,
        qr_rotated_at TEXT,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
        FOREIGN KEY (floor_id) REFERENCES floors(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_tables_qr_token ON restaurant_tables(qr_token);
      CREATE INDEX IF NOT EXISTS idx_tables_branch ON restaurant_tables(branch_id, floor_id);

      CREATE TABLE IF NOT EXISTS kitchen_stations (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS wifi_settings (
        branch_id INTEGER PRIMARY KEY,
        ssid TEXT NOT NULL,
        password TEXT NOT NULL DEFAULT '',
        security_type TEXT NOT NULL DEFAULT 'WPA2',
        show_on_qr_menu INTEGER NOT NULL DEFAULT 1,
        password_hash_preview TEXT,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS permissions (
        key TEXT PRIMARY KEY,
        perm_group TEXT NOT NULL,
        description TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS roles (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        is_system INTEGER NOT NULL DEFAULT 1,
        permission_keys_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        company_id INTEGER,
        restaurant_id INTEGER NOT NULL,
        default_branch_id INTEGER,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        phone TEXT,
        password_hash TEXT NOT NULL,
        pin_hash TEXT,
        is_owner INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        last_login_at TEXT,
        roles_json TEXT NOT NULL,
        FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL,
        FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        device_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        user_id INTEGER,
        branch_id INTEGER,
        action TEXT NOT NULL,
        auditable_type TEXT,
        auditable_id TEXT,
        actor_name TEXT,
        actor_email TEXT,
        ip_address TEXT,
        new_values_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(id DESC);

      CREATE TABLE IF NOT EXISTS allergens (
        id INTEGER PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS menus (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER,
        name TEXT NOT NULL,
        description TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS menu_categories (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        menu_id INTEGER NOT NULL,
        parent_id INTEGER,
        name TEXT NOT NULL,
        description TEXT,
        sort_order INTEGER NOT NULL DEFAULT 1,
        is_active INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (menu_id) REFERENCES menus(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS modifier_groups (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        is_required INTEGER NOT NULL DEFAULT 0,
        min_selections INTEGER NOT NULL DEFAULT 0,
        max_selections INTEGER NOT NULL DEFAULT 1,
        is_active INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS modifiers (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        modifier_group_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        price_delta REAL NOT NULL DEFAULT 0,
        is_default INTEGER NOT NULL DEFAULT 0,
        is_available INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (modifier_group_id) REFERENCES modifier_groups(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        category_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        sku TEXT NOT NULL,
        image_data_url TEXT,
        base_price REAL NOT NULL DEFAULT 0,
        dine_in_price REAL,
        takeaway_price REAL,
        delivery_price REAL,
        tax_rate_override REAL,
        prep_time_minutes INTEGER NOT NULL DEFAULT 12,
        is_available INTEGER NOT NULL DEFAULT 1,
        is_sold_out INTEGER NOT NULL DEFAULT 0,
        dietary_tags_json TEXT NOT NULL,
        spice_level INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 1,
        modifier_group_ids_json TEXT NOT NULL,
        allergen_ids_json TEXT NOT NULL,
        kitchen_station_ids_json TEXT NOT NULL,
        branch_ids_json TEXT NOT NULL,
        schedules_json TEXT NOT NULL,
        FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE,
        FOREIGN KEY (category_id) REFERENCES menu_categories(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id, sort_order);

      CREATE TABLE IF NOT EXISTS product_variations (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        product_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        sku TEXT,
        price REAL NOT NULL DEFAULT 0,
        takeaway_price REAL,
        delivery_price REAL,
        is_default INTEGER NOT NULL DEFAULT 0,
        is_available INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS table_sessions (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        table_id INTEGER NOT NULL,
        session_code TEXT NOT NULL,
        status TEXT NOT NULL,
        merged_table_ids_json TEXT NOT NULL,
        opened_at TEXT NOT NULL,
        expires_at TEXT,
        closed_at TEXT,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
        FOREIGN KEY (table_id) REFERENCES restaurant_tables(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_table_sessions_lookup ON table_sessions(table_id, status);

      CREATE TABLE IF NOT EXISTS table_session_guests (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        table_session_id INTEGER NOT NULL,
        guest_label TEXT NOT NULL,
        guest_token_hash TEXT NOT NULL,
        is_host INTEGER NOT NULL DEFAULT 0,
        joined_at TEXT NOT NULL,
        FOREIGN KEY (table_session_id) REFERENCES table_sessions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_session_guests_token ON table_session_guests(guest_token_hash);

      CREATE TABLE IF NOT EXISTS table_reservations (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        table_id INTEGER,
        guest_name TEXT NOT NULL,
        guest_phone TEXT NOT NULL,
        party_size INTEGER NOT NULL,
        reserved_for TEXT NOT NULL,
        status TEXT NOT NULL,
        notes TEXT,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS customer_requests (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        table_id INTEGER NOT NULL,
        table_session_id INTEGER NOT NULL,
        session_guest_id INTEGER,
        request_type TEXT NOT NULL,
        notes TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        table_id INTEGER,
        table_session_id INTEGER,
        session_guest_id INTEGER,
        customer_id INTEGER,
        created_by_user_id INTEGER,
        order_number TEXT NOT NULL,
        order_type TEXT NOT NULL,
        source TEXT NOT NULL,
        status TEXT NOT NULL,
        payment_status TEXT NOT NULL,
        customer_name TEXT,
        customer_phone TEXT,
        notes TEXT,
        currency_code TEXT NOT NULL,
        subtotal REAL NOT NULL DEFAULT 0,
        discount_total REAL NOT NULL DEFAULT 0,
        coupon_code TEXT,
        tax_total REAL NOT NULL DEFAULT 0,
        service_charge_total REAL NOT NULL DEFAULT 0,
        grand_total REAL NOT NULL DEFAULT 0,
        idempotency_key TEXT,
        confirmed_at TEXT,
        ready_at TEXT,
        served_at TEXT,
        completed_at TEXT,
        cancelled_at TEXT,
        cancellation_reason TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_orders_branch_status_created ON orders(branch_id, status, created_at);
      CREATE INDEX IF NOT EXISTS idx_orders_idempotency ON orders(branch_id, idempotency_key);

      CREATE TABLE IF NOT EXISTS order_items (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        order_id INTEGER NOT NULL,
        product_id INTEGER,
        variation_id INTEGER,
        kitchen_station_id INTEGER,
        session_guest_id INTEGER,
        product_name TEXT NOT NULL,
        product_sku TEXT NOT NULL,
        variation_name TEXT,
        quantity INTEGER NOT NULL,
        unit_price REAL NOT NULL,
        modifiers_total REAL NOT NULL DEFAULT 0,
        tax_rate REAL NOT NULL DEFAULT 0,
        tax_amount REAL NOT NULL DEFAULT 0,
        line_total REAL NOT NULL DEFAULT 0,
        notes TEXT,
        status TEXT NOT NULL,
        cancellation_reason TEXT,
        FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS order_item_modifiers (
        id INTEGER PRIMARY KEY,
        order_item_id INTEGER NOT NULL,
        modifier_id INTEGER,
        modifier_group_name TEXT NOT NULL,
        modifier_name TEXT NOT NULL,
        price_delta REAL NOT NULL DEFAULT 0,
        FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS order_status_history (
        id INTEGER PRIMARY KEY,
        order_id INTEGER NOT NULL,
        changed_by_user_id INTEGER,
        from_status TEXT,
        to_status TEXT NOT NULL,
        notes TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS kitchen_tickets (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        order_id INTEGER NOT NULL,
        kitchen_station_id INTEGER,
        ticket_number TEXT NOT NULL,
        status TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0,
        assigned_to_user_id INTEGER,
        started_at TEXT,
        ready_at TEXT,
        served_at TEXT,
        bumped_at TEXT,
        recalled_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
        FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_kds_branch_status ON kitchen_tickets(branch_id, status, created_at);

      CREATE TABLE IF NOT EXISTS kitchen_ticket_items (
        id INTEGER PRIMARY KEY,
        kitchen_ticket_id INTEGER NOT NULL,
        order_item_id INTEGER NOT NULL,
        status TEXT NOT NULL,
        FOREIGN KEY (kitchen_ticket_id) REFERENCES kitchen_tickets(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS cashier_shifts (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        terminal_name TEXT NOT NULL,
        status TEXT NOT NULL,
        opening_float REAL NOT NULL DEFAULT 0,
        expected_cash REAL NOT NULL DEFAULT 0,
        counted_cash REAL,
        cash_variance REAL,
        closing_notes TEXT,
        opened_at TEXT NOT NULL,
        closed_at TEXT,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS cash_drawer_movements (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        cashier_shift_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        movement_type TEXT NOT NULL,
        amount REAL NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (cashier_shift_id) REFERENCES cashier_shifts(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS payments (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        order_id INTEGER NOT NULL,
        cashier_shift_id INTEGER,
        processed_by_user_id INTEGER,
        payment_method TEXT NOT NULL,
        amount REAL NOT NULL,
        tip_amount REAL NOT NULL DEFAULT 0,
        tendered_amount REAL,
        change_given REAL NOT NULL DEFAULT 0,
        reference_number TEXT,
        status TEXT NOT NULL,
        idempotency_key TEXT,
        paid_at TEXT NOT NULL,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
        FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_payments_branch_order ON payments(branch_id, order_id);

      CREATE TABLE IF NOT EXISTS refunds (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        order_id INTEGER NOT NULL,
        payment_id INTEGER NOT NULL,
        cashier_shift_id INTEGER,
        refunded_by_user_id INTEGER NOT NULL,
        refund_method TEXT NOT NULL,
        amount REAL NOT NULL,
        reason TEXT NOT NULL,
        refunded_at TEXT NOT NULL,
        FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS invoices (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        order_id INTEGER NOT NULL,
        invoice_number TEXT NOT NULL,
        currency_code TEXT NOT NULL,
        subtotal REAL NOT NULL,
        discount_total REAL NOT NULL,
        tax_total REAL NOT NULL,
        service_charge_total REAL NOT NULL,
        grand_total REAL NOT NULL,
        paid_total REAL NOT NULL,
        snapshot_payload_json TEXT NOT NULL,
        issued_at TEXT NOT NULL,
        FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS ingredients (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        sku TEXT NOT NULL,
        category TEXT NOT NULL,
        base_unit TEXT NOT NULL,
        current_stock REAL NOT NULL DEFAULT 0,
        par_level REAL NOT NULL DEFAULT 0,
        reorder_point REAL NOT NULL DEFAULT 0,
        unit_cost REAL NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS recipes (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        yield_quantity REAL NOT NULL DEFAULT 1,
        notes TEXT,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS recipe_items (
        id INTEGER PRIMARY KEY,
        recipe_id INTEGER NOT NULL,
        ingredient_id INTEGER NOT NULL,
        quantity_required REAL NOT NULL,
        unit TEXT NOT NULL,
        wastage_factor_pct REAL NOT NULL DEFAULT 0,
        FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS stock_movements (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        ingredient_id INTEGER NOT NULL,
        user_id INTEGER,
        movement_type TEXT NOT NULL,
        quantity_delta REAL NOT NULL,
        balance_after REAL NOT NULL,
        unit_cost REAL NOT NULL DEFAULT 0,
        reference_type TEXT,
        reference_id INTEGER,
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_stock_movements_branch ON stock_movements(branch_id, ingredient_id, created_at);

      CREATE TABLE IF NOT EXISTS wastage_logs (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        ingredient_id INTEGER NOT NULL,
        logged_by_user_id INTEGER NOT NULL,
        quantity REAL NOT NULL,
        reason TEXT NOT NULL,
        estimated_cost REAL NOT NULL,
        notes TEXT,
        logged_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS suppliers (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        contact_name TEXT,
        phone TEXT,
        email TEXT,
        address TEXT,
        payment_terms TEXT,
        is_active INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS purchase_orders (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        supplier_id INTEGER NOT NULL,
        created_by_user_id INTEGER NOT NULL,
        po_number TEXT NOT NULL,
        status TEXT NOT NULL,
        expected_date TEXT,
        subtotal REAL NOT NULL DEFAULT 0,
        tax_total REAL NOT NULL DEFAULT 0,
        grand_total REAL NOT NULL DEFAULT 0,
        notes TEXT,
        ordered_at TEXT,
        received_at TEXT
      );

      CREATE TABLE IF NOT EXISTS purchase_order_items (
        id INTEGER PRIMARY KEY,
        purchase_order_id INTEGER NOT NULL,
        ingredient_id INTEGER NOT NULL,
        quantity_ordered REAL NOT NULL,
        quantity_received REAL NOT NULL DEFAULT 0,
        unit_cost REAL NOT NULL,
        line_total REAL NOT NULL,
        FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS goods_receipts (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        purchase_order_id INTEGER NOT NULL,
        received_by_user_id INTEGER NOT NULL,
        grn_number TEXT NOT NULL,
        supplier_invoice_number TEXT,
        notes TEXT,
        received_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS goods_receipt_items (
        id INTEGER PRIMARY KEY,
        goods_receipt_id INTEGER NOT NULL,
        purchase_order_item_id INTEGER NOT NULL,
        ingredient_id INTEGER NOT NULL,
        quantity_received REAL NOT NULL,
        unit_cost REAL NOT NULL,
        batch_number TEXT,
        expiry_date TEXT,
        FOREIGN KEY (goods_receipt_id) REFERENCES goods_receipts(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS expense_categories (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        is_system INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS expenses (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        expense_category_id INTEGER NOT NULL,
        recorded_by_user_id INTEGER,
        reference_number TEXT,
        vendor_name TEXT NOT NULL,
        description TEXT NOT NULL,
        amount REAL NOT NULL,
        payment_method TEXT NOT NULL,
        incurred_at TEXT NOT NULL,
        notes TEXT
      );

      CREATE TABLE IF NOT EXISTS staff_profiles (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        user_id INTEGER NOT NULL,
        branch_id INTEGER,
        job_title TEXT NOT NULL,
        employment_type TEXT NOT NULL,
        pay_basis TEXT NOT NULL,
        base_salary REAL NOT NULL DEFAULT 0,
        hourly_rate REAL NOT NULL DEFAULT 0,
        hired_on TEXT,
        is_active INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS staff_attendance_logs (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        branch_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        clock_in_at TEXT NOT NULL,
        clock_out_at TEXT,
        minutes_worked INTEGER NOT NULL DEFAULT 0,
        notes TEXT
      );

      CREATE TABLE IF NOT EXISTS payroll_runs (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        generated_by_user_id INTEGER,
        period_label TEXT NOT NULL,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        status TEXT NOT NULL,
        total_gross REAL NOT NULL DEFAULT 0,
        total_deductions REAL NOT NULL DEFAULT 0,
        total_net REAL NOT NULL DEFAULT 0,
        paid_at TEXT
      );

      CREATE TABLE IF NOT EXISTS payroll_run_items (
        id INTEGER PRIMARY KEY,
        payroll_run_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        staff_name TEXT NOT NULL,
        hours_worked REAL NOT NULL DEFAULT 0,
        base_pay REAL NOT NULL DEFAULT 0,
        overtime_pay REAL NOT NULL DEFAULT 0,
        bonus_pay REAL NOT NULL DEFAULT 0,
        deductions REAL NOT NULL DEFAULT 0,
        net_pay REAL NOT NULL DEFAULT 0,
        FOREIGN KEY (payroll_run_id) REFERENCES payroll_runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS customers (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        email TEXT,
        loyalty_points INTEGER NOT NULL DEFAULT 0,
        lifetime_spend REAL NOT NULL DEFAULT 0,
        visit_count INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        last_visit_at TEXT
      );

      CREATE TABLE IF NOT EXISTS loyalty_transactions (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL,
        branch_id INTEGER,
        order_id INTEGER,
        type TEXT NOT NULL,
        points_delta INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        notes TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS coupons (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        code TEXT NOT NULL,
        description TEXT NOT NULL,
        discount_type TEXT NOT NULL,
        discount_value REAL NOT NULL,
        min_order_amount REAL NOT NULL DEFAULT 0,
        max_discount_amount REAL,
        usage_limit INTEGER,
        times_used INTEGER NOT NULL DEFAULT 0,
        starts_at TEXT,
        expires_at TEXT,
        is_active INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS local_network_configs (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        local_domain TEXT NOT NULL,
        local_server_ip TEXT NOT NULL,
        https_port INTEGER NOT NULL DEFAULT 443,
        ws_port INTEGER NOT NULL DEFAULT 8080,
        mdns_enabled INTEGER NOT NULL DEFAULT 1,
        split_dns_enabled INTEGER NOT NULL DEFAULT 1,
        tls_enabled INTEGER NOT NULL DEFAULT 1,
        ca_common_name TEXT NOT NULL,
        ca_fingerprint_sha256 TEXT NOT NULL,
        server_cert_expires_at TEXT,
        upstream_dns TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS registered_lan_devices (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        device_uuid TEXT NOT NULL,
        device_name TEXT NOT NULL,
        device_role TEXT NOT NULL,
        platform TEXT NOT NULL,
        lan_ip TEXT,
        user_agent TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        last_seen_at TEXT,
        revoked_at TEXT
      );

      CREATE TABLE IF NOT EXISTS cloud_backups (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        installation_id INTEGER NOT NULL,
        backup_filename TEXT NOT NULL,
        file_size_bytes INTEGER NOT NULL,
        checksum_sha256 TEXT NOT NULL,
        is_encrypted INTEGER NOT NULL DEFAULT 1,
        backed_up_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cloud_conflicts (
        id INTEGER PRIMARY KEY,
        uuid TEXT NOT NULL UNIQUE,
        installation_id INTEGER NOT NULL,
        mutation_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id INTEGER NOT NULL,
        action TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        conflict_details_json TEXT,
        occurred_at TEXT NOT NULL
      );
    `,
  },
  {
    version: '002_sync_outbox_and_identity_indexes',
    description: 'Add persistent sync_outbox table and multi-company/branch lookup indexes',
    sql: `
      CREATE TABLE IF NOT EXISTS sync_outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        company_uuid TEXT,
        restaurant_uuid TEXT,
        branch_uuid TEXT,
        entity_type TEXT NOT NULL,
        entity_uuid TEXT NOT NULL,
        action TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        retry_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL,
        synced_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON sync_outbox(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_branches_company ON branches(company_id, restaurant_id);
      CREATE INDEX IF NOT EXISTS idx_users_company ON users(company_id, restaurant_id);
    `,
  },
  {
    version: '003_phase2_durable_sync',
    description: 'Upgrade sync_outbox with idempotency and retry scheduling; add sync_inbox, cloud_sync_state, and entity_sync_versions',
    sql: `
      ALTER TABLE sync_outbox ADD COLUMN event_type TEXT NOT NULL DEFAULT '';
      ALTER TABLE sync_outbox ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE sync_outbox ADD COLUMN idempotency_key TEXT;
      ALTER TABLE sync_outbox ADD COLUMN next_retry_at TEXT;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_outbox_idemp ON sync_outbox(branch_uuid, idempotency_key);

      CREATE TABLE IF NOT EXISTS sync_inbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        command_id TEXT NOT NULL UNIQUE,
        cloud_command_row_id INTEGER,
        company_uuid TEXT,
        branch_uuid TEXT,
        command_type TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_uuid TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'applied',
        error_message TEXT,
        received_at TEXT NOT NULL,
        applied_at TEXT
      );

      CREATE TABLE IF NOT EXISTS cloud_sync_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        cloud_url TEXT NOT NULL DEFAULT '',
        cloud_company_uuid TEXT,
        cloud_restaurant_uuid TEXT,
        cloud_branch_uuid TEXT,
        branch_credential_id TEXT,
        encrypted_secret TEXT,
        pairing_status TEXT NOT NULL DEFAULT 'unpaired',
        last_sync_at TEXT,
        last_sync_error TEXT,
        last_heartbeat_at TEXT,
        last_command_cursor INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS entity_sync_versions (
        entity_key TEXT PRIMARY KEY,
        version INTEGER NOT NULL DEFAULT 1,
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
];

export function runMigrations(db: DatabaseSync): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedStmt = db.prepare('SELECT version FROM schema_migrations');
  const appliedVersions = new Set(
    (appliedStmt.all() as Array<{ version: string }>).map((row) => row.version)
  );

  const newlyApplied: string[] = [];
  const insertMigration = db.prepare(
    'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
  );

  for (const migration of MIGRATIONS) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.sql);
      insertMigration.run(migration.version, migration.description, new Date().toISOString());
      db.exec('COMMIT');
      newlyApplied.push(migration.version);
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if transaction wasn't open
      }
      throw error;
    }
  }

  return newlyApplied;
}
