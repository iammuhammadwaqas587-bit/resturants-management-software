import type { DatabaseSync } from 'node:sqlite';

export interface CloudMigration {
  version: string;
  description: string;
  sql: string;
}

export const CLOUD_MIGRATIONS: CloudMigration[] = [
  {
    version: '001_cloud_control_plane',
    description: 'Create multi-company, multi-branch cloud control plane, credentials, event ingestion, and command tables',
    sql: `
      CREATE TABLE IF NOT EXISTS cloud_users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cloud_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES cloud_users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS cloud_companies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        owner_user_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        legal_name TEXT,
        code TEXT NOT NULL,
        country_code TEXT NOT NULL DEFAULT 'US',
        currency_code TEXT NOT NULL DEFAULT 'USD',
        timezone TEXT NOT NULL DEFAULT 'UTC',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (owner_user_id) REFERENCES cloud_users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS cloud_company_members (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        company_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        role TEXT NOT NULL,
        branch_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        UNIQUE(company_id, user_id),
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES cloud_users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS cloud_restaurants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        company_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        legal_name TEXT,
        address_line_1 TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        country_code TEXT NOT NULL DEFAULT 'US',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT,
        currency_code TEXT NOT NULL DEFAULT 'USD',
        currency_symbol TEXT NOT NULL DEFAULT '$',
        timezone TEXT NOT NULL DEFAULT 'UTC',
        default_tax_rate REAL NOT NULL DEFAULT 0,
        tax_inclusive INTEGER NOT NULL DEFAULT 0,
        service_charge_rate REAL NOT NULL DEFAULT 0,
        settings_json TEXT NOT NULL DEFAULT '{}',
        catalog_version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS cloud_branches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        company_id INTEGER NOT NULL,
        restaurant_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        address TEXT,
        phone TEXT,
        timezone TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        registration_status TEXT NOT NULL DEFAULT 'unpaired',
        installation_uuid TEXT,
        last_seen_at TEXT,
        last_sync_at TEXT,
        last_sync_status TEXT,
        pending_outbox_count INTEGER NOT NULL DEFAULT 0,
        failed_outbox_count INTEGER NOT NULL DEFAULT 0,
        app_version TEXT,
        config_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE,
        FOREIGN KEY (restaurant_id) REFERENCES cloud_restaurants(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_cloud_branches_company ON cloud_branches(company_id, restaurant_id);

      CREATE TABLE IF NOT EXISTS cloud_branch_registration_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        company_id INTEGER NOT NULL,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        token_prefix TEXT NOT NULL,
        created_by_user_id INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE,
        FOREIGN KEY (branch_id) REFERENCES cloud_branches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS cloud_branch_credentials (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        company_id INTEGER NOT NULL,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        credential_id TEXT NOT NULL UNIQUE,
        secret_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        last_used_at TEXT,
        expires_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE,
        FOREIGN KEY (branch_id) REFERENCES cloud_branches(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_cloud_branch_creds_lookup ON cloud_branch_credentials(credential_id, status);

      CREATE TABLE IF NOT EXISTS cloud_branch_nonces (
        nonce_key TEXT PRIMARY KEY,
        branch_id INTEGER NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cloud_nonces_exp ON cloud_branch_nonces(expires_at);

      CREATE TABLE IF NOT EXISTS cloud_ingested_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE,
        company_id INTEGER NOT NULL,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        source_created_at TEXT NOT NULL,
        received_at TEXT NOT NULL,
        processing_status TEXT NOT NULL DEFAULT 'processed',
        error_message TEXT,
        UNIQUE(branch_id, idempotency_key),
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE,
        FOREIGN KEY (branch_id) REFERENCES cloud_branches(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_cloud_events_branch_status ON cloud_ingested_events(company_id, branch_id, processing_status, received_at DESC);

      CREATE TABLE IF NOT EXISTS cloud_synced_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL,
        company_id INTEGER NOT NULL,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        order_uuid TEXT NOT NULL,
        order_number TEXT NOT NULL,
        order_type TEXT NOT NULL,
        source TEXT NOT NULL,
        status TEXT NOT NULL,
        payment_status TEXT NOT NULL,
        currency_code TEXT NOT NULL,
        subtotal REAL NOT NULL DEFAULT 0,
        discount_total REAL NOT NULL DEFAULT 0,
        tax_total REAL NOT NULL DEFAULT 0,
        service_charge_total REAL NOT NULL DEFAULT 0,
        grand_total REAL NOT NULL DEFAULT 0,
        paid_total REAL NOT NULL DEFAULT 0,
        items_json TEXT NOT NULL DEFAULT '[]',
        order_created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(branch_id, order_uuid),
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE,
        FOREIGN KEY (branch_id) REFERENCES cloud_branches(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_cloud_orders_company_branch ON cloud_synced_orders(company_id, branch_id, order_created_at DESC);

      CREATE TABLE IF NOT EXISTS cloud_synced_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL,
        company_id INTEGER NOT NULL,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        payment_uuid TEXT NOT NULL,
        order_uuid TEXT NOT NULL,
        payment_method TEXT NOT NULL,
        amount REAL NOT NULL DEFAULT 0,
        tip_amount REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        paid_at TEXT NOT NULL,
        UNIQUE(branch_id, payment_uuid),
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE,
        FOREIGN KEY (branch_id) REFERENCES cloud_branches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS cloud_synced_inventory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        ingredient_uuid TEXT NOT NULL,
        name TEXT NOT NULL,
        sku TEXT NOT NULL,
        category TEXT NOT NULL,
        base_unit TEXT NOT NULL,
        current_stock REAL NOT NULL DEFAULT 0,
        par_level REAL NOT NULL DEFAULT 0,
        reorder_point REAL NOT NULL DEFAULT 0,
        unit_cost REAL NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        UNIQUE(branch_id, ingredient_uuid),
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE,
        FOREIGN KEY (branch_id) REFERENCES cloud_branches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS cloud_synced_stock_movements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL,
        company_id INTEGER NOT NULL,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        movement_uuid TEXT NOT NULL,
        ingredient_uuid TEXT NOT NULL,
        movement_type TEXT NOT NULL,
        quantity_delta REAL NOT NULL,
        balance_after REAL NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(branch_id, movement_uuid),
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE,
        FOREIGN KEY (branch_id) REFERENCES cloud_branches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS cloud_catalog_products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        company_id INTEGER NOT NULL,
        restaurant_id INTEGER NOT NULL,
        category_name TEXT NOT NULL,
        name TEXT NOT NULL,
        sku TEXT NOT NULL,
        description TEXT,
        base_price REAL NOT NULL DEFAULT 0,
        dine_in_price REAL,
        takeaway_price REAL,
        delivery_price REAL,
        is_available INTEGER NOT NULL DEFAULT 1,
        is_sold_out INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        UNIQUE(restaurant_id, sku),
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE,
        FOREIGN KEY (restaurant_id) REFERENCES cloud_restaurants(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS cloud_branch_commands (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        command_id TEXT NOT NULL UNIQUE,
        company_id INTEGER NOT NULL,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        target_scope TEXT NOT NULL,
        command_type TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_uuid TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        ack_error TEXT,
        created_at TEXT NOT NULL,
        delivered_at TEXT,
        acknowledged_at TEXT,
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE,
        FOREIGN KEY (branch_id) REFERENCES cloud_branches(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_cloud_commands_branch_pending ON cloud_branch_commands(branch_id, status, id);

      CREATE TABLE IF NOT EXISTS cloud_sync_conflicts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        company_id INTEGER NOT NULL,
        restaurant_id INTEGER NOT NULL,
        branch_id INTEGER NOT NULL,
        source_event_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_uuid TEXT NOT NULL,
        conflict_reason TEXT NOT NULL,
        local_payload_json TEXT NOT NULL,
        cloud_payload_json TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        resolved_by_user_id INTEGER,
        resolved_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (company_id) REFERENCES cloud_companies(id) ON DELETE CASCADE,
        FOREIGN KEY (branch_id) REFERENCES cloud_branches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS cloud_audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL UNIQUE,
        company_id INTEGER,
        branch_id INTEGER,
        actor_type TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        target_type TEXT,
        target_id TEXT,
        ip_address TEXT,
        details_json TEXT,
        created_at TEXT NOT NULL
      );
    `,
  },
];

export function runCloudMigrations(db: DatabaseSync): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cloud_schema_migrations (
      version TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    (db.prepare('SELECT version FROM cloud_schema_migrations').all() as Array<{ version: string }>).map(
      (r) => r.version
    )
  );
  const newlyApplied: string[] = [];
  const insert = db.prepare(
    'INSERT INTO cloud_schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
  );

  for (const m of CLOUD_MIGRATIONS) {
    if (applied.has(m.version)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(m.sql);
      insert.run(m.version, m.description, new Date().toISOString());
      db.exec('COMMIT');
      newlyApplied.push(m.version);
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw error;
    }
  }

  return newlyApplied;
}
