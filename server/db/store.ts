import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { RuntimeConfig } from '../config/runtime';
import type {
  CompanyRecord,
  LocalDatabase,
  PermissionRecord,
  RoleRecord,
  StoredAuditLog,
  StoredSession,
  StoredUser,
} from '../types/database';
import { ensureCompanyAndIdentity, migrateLegacyJsonIfNeeded, type JsonMigrationResult } from './jsonMigration';
import {
  checkDatabaseIntegrity,
  createLocalSqliteBackup,
  openSqliteDatabase,
  runInTransaction,
  type SqliteIntegrityStatus,
} from './sqlite';

export const DEFAULT_ALLERGENS: LocalDatabase['allergens'] = [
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

export const DEFAULT_PERMISSIONS: PermissionRecord[] = [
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

export function createDefaultRoles(): RoleRecord[] {
  return [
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
}

export function createEmptyDb(): LocalDatabase {
  return {
    installation: null,
    company: null,
    restaurant: null,
    branches: [],
    floors: [],
    tables: [],
    kitchen_stations: [],
    wifi: null,
    permissions: DEFAULT_PERMISSIONS.map((p) => ({ ...p })),
    roles: createDefaultRoles(),
    users: [],
    sessions: [],
    audit_logs: [],
    allergens: DEFAULT_ALLERGENS.map((a) => ({ ...a })),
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

type SliceKey =
  | 'core'
  | 'rbac'
  | 'audit'
  | 'floorplan'
  | 'catalog'
  | 'guest_sessions'
  | 'orders_kds'
  | 'pos_finance'
  | 'inventory'
  | 'expenses_hr'
  | 'crm'
  | 'deployment_cloud';

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function hashValue(val: unknown): string {
  return crypto.createHash('sha1').update(JSON.stringify(val)).digest('hex');
}

function sliceHashesForDb(db: LocalDatabase): Record<SliceKey, string> {
  return {
    core: hashValue([db.installation, db.company, db.restaurant, db.branches]),
    rbac: hashValue([db.permissions, db.roles, db.users, db.sessions]),
    audit: hashValue(db.audit_logs),
    floorplan: hashValue([db.floors, db.tables, db.kitchen_stations, db.wifi]),
    catalog: hashValue([db.allergens, db.menus, db.menu_categories, db.modifier_groups, db.products]),
    guest_sessions: hashValue([db.table_sessions, db.table_reservations, db.customer_requests]),
    orders_kds: hashValue([db.orders, db.kitchen_tickets]),
    pos_finance: hashValue([db.cashier_shifts, db.cash_drawer_movements, db.payments, db.refunds, db.invoices]),
    inventory: hashValue([
      db.ingredients,
      db.recipes,
      db.stock_movements,
      db.wastage_logs,
      db.suppliers,
      db.purchase_orders,
      db.goods_receipts,
    ]),
    expenses_hr: hashValue([
      db.expense_categories,
      db.expenses,
      db.staff_profiles,
      db.staff_attendance_logs,
      db.payroll_runs,
    ]),
    crm: hashValue([db.customers, db.loyalty_transactions, db.coupons]),
    deployment_cloud: hashValue([
      db.local_network_configs,
      db.registered_lan_devices,
      db.cloud_backups,
      db.cloud_conflicts,
    ]),
  };
}

export class LocalSqliteStore {
  readonly sqlite: DatabaseSync;
  readonly config: RuntimeConfig;
  readonly migrationResult: JsonMigrationResult;
  private lastHashes: Partial<Record<SliceKey, string>> = {};
  private closed = false;

  constructor(config: RuntimeConfig) {
    this.config = config;
    this.sqlite = openSqliteDatabase(config.dbFile);

    const hasExistingData = this.hasExistingDatabaseState();
    this.migrationResult = migrateLegacyJsonIfNeeded(
      hasExistingData,
      config,
      createEmptyDb,
      DEFAULT_ALLERGENS,
      DEFAULT_PERMISSIONS,
      createDefaultRoles(),
      (db) => this.saveDb(db, true)
    );

    if (!this.migrationResult.migrated) {
      if (!hasExistingData) {
        this.saveDb(createEmptyDb(), true);
      } else {
        const current = this.loadDb();
        const { companyCreated } = ensureCompanyAndIdentity(current);
        if (companyCreated) {
          this.saveDb(current);
        }
      }
    }
  }

  private hasExistingDatabaseState(): boolean {
    const installCount = (
      this.sqlite.prepare('SELECT COUNT(*) AS cnt FROM installation_metadata').get() as { cnt: number }
    ).cnt;
    const roleCount = (
      this.sqlite.prepare('SELECT COUNT(*) AS cnt FROM roles').get() as { cnt: number }
    ).cnt;
    const restCount = (
      this.sqlite.prepare('SELECT COUNT(*) AS cnt FROM restaurants').get() as { cnt: number }
    ).cnt;
    return installCount > 0 || restCount > 0 || roleCount > 0;
  }

  getIntegrityStatus(): SqliteIntegrityStatus {
    return checkDatabaseIntegrity(this.sqlite);
  }

  getOutboxPendingCount(): number {
    const row = this.sqlite
      .prepare("SELECT COUNT(*) AS cnt FROM sync_outbox WHERE status = 'pending'")
      .get() as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  async createBackup(label = 'manual') {
    return createLocalSqliteBackup(this.sqlite, this.config.backupDir, label);
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.sqlite.close();
    }
  }

  loadDb(): LocalDatabase {
    const db = createEmptyDb();

    const instRow = this.sqlite
      .prepare('SELECT * FROM installation_metadata WHERE id = 1')
      .get() as Record<string, unknown> | undefined;

    if (instRow) {
      db.installation = {
        installation_uuid: String(instRow.installation_uuid),
        company_id: instRow.company_id !== null && instRow.company_id !== undefined ? Number(instRow.company_id) : undefined,
        company_uuid: instRow.company_uuid ? String(instRow.company_uuid) : null,
        restaurant_uuid: instRow.restaurant_uuid ? String(instRow.restaurant_uuid) : null,
        branch_uuid: instRow.branch_uuid ? String(instRow.branch_uuid) : null,
        deployment_mode: (instRow.deployment_mode === 'branch_connected' ? 'branch_connected' : 'standalone'),
        app_version: String(instRow.app_version ?? '1.0.0'),
        setup_completed: Number(instRow.setup_completed) === 1,
        setup_completed_at: instRow.setup_completed_at ? String(instRow.setup_completed_at) : null,
        cloud_registered: Number(instRow.cloud_registered) === 1,
        cloud_registered_at: instRow.cloud_registered_at ? String(instRow.cloud_registered_at) : null,
      };
    }

    const companyRow = this.sqlite
      .prepare('SELECT * FROM companies ORDER BY id ASC LIMIT 1')
      .get() as Record<string, unknown> | undefined;
    if (companyRow) {
      db.company = {
        id: Number(companyRow.id),
        uuid: String(companyRow.uuid),
        name: String(companyRow.name),
        legal_name: companyRow.legal_name ? String(companyRow.legal_name) : null,
        code: String(companyRow.code),
        country_code: String(companyRow.country_code),
        currency_code: String(companyRow.currency_code),
        timezone: String(companyRow.timezone),
        status: companyRow.status === 'suspended' ? 'suspended' : 'active',
        created_at: String(companyRow.created_at),
        updated_at: String(companyRow.updated_at),
      };
    }

    const restRow = this.sqlite
      .prepare('SELECT * FROM restaurants ORDER BY id ASC LIMIT 1')
      .get() as Record<string, unknown> | undefined;
    if (restRow) {
      db.restaurant = {
        id: Number(restRow.id),
        uuid: String(restRow.uuid),
        company_id: restRow.company_id !== null && restRow.company_id !== undefined ? Number(restRow.company_id) : undefined,
        name: String(restRow.name),
        legal_name: restRow.legal_name ? String(restRow.legal_name) : null,
        logo_data_url: restRow.logo_data_url ? String(restRow.logo_data_url) : null,
        address_line_1: String(restRow.address_line_1),
        city: String(restRow.city),
        country_code: String(restRow.country_code),
        phone: String(restRow.phone),
        email: restRow.email ? String(restRow.email) : null,
        currency_code: String(restRow.currency_code),
        currency_symbol: String(restRow.currency_symbol),
        timezone: String(restRow.timezone),
        default_tax_rate: Number(restRow.default_tax_rate),
        tax_inclusive: Number(restRow.tax_inclusive) === 1,
        service_charge_rate: Number(restRow.service_charge_rate),
        settings: parseJson(String(restRow.settings_json), {
          receipt_header: String(restRow.name),
          receipt_footer: 'Thank you for dining with us.',
          printer_connection_type: 'lan' as const,
          printer_address: null,
          customer_registration_required: false,
          auto_backup_enabled: true,
          backup_frequency: 'daily' as const,
          cloud_sync_enabled: false,
          opening_hours: [],
        }),
      };
    }

    db.branches = (this.sqlite.prepare('SELECT * FROM branches ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      company_id: r.company_id !== null && r.company_id !== undefined ? Number(r.company_id) : undefined,
      restaurant_id: Number(r.restaurant_id),
      name: String(r.name),
      code: String(r.code),
      address: r.address ? String(r.address) : null,
      phone: r.phone ? String(r.phone) : null,
      timezone: r.timezone ? String(r.timezone) : null,
      is_primary: Number(r.is_primary) === 1,
      is_active: Number(r.is_active) === 1,
    }));

    db.floors = (this.sqlite.prepare('SELECT * FROM floors ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      branch_id: Number(r.branch_id),
      name: String(r.name),
      sort_order: Number(r.sort_order),
      is_active: Number(r.is_active) === 1,
    }));

    db.tables = (this.sqlite.prepare('SELECT * FROM restaurant_tables ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      branch_id: Number(r.branch_id),
      floor_id: Number(r.floor_id),
      table_number: String(r.table_number),
      name: String(r.name),
      capacity: Number(r.capacity),
      status: String(r.status) as LocalDatabase['tables'][number]['status'],
      merged_group_uuid: r.merged_group_uuid ? String(r.merged_group_uuid) : null,
      is_active: Number(r.is_active) === 1,
      qr_token: String(r.qr_token),
      qr_rotated_at: r.qr_rotated_at ? String(r.qr_rotated_at) : null,
    }));

    db.kitchen_stations = (this.sqlite.prepare('SELECT * FROM kitchen_stations ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      branch_id: Number(r.branch_id),
      name: String(r.name),
      code: String(r.code),
    }));

    const wifiRow = this.sqlite
      .prepare('SELECT * FROM wifi_settings ORDER BY branch_id ASC LIMIT 1')
      .get() as Record<string, unknown> | undefined;
    if (wifiRow) {
      db.wifi = {
        branch_id: Number(wifiRow.branch_id),
        ssid: String(wifiRow.ssid),
        password: String(wifiRow.password ?? ''),
        security_type: String(wifiRow.security_type ?? 'WPA2') as 'WPA2' | 'WPA3' | 'nopass',
        show_on_qr_menu: Number(wifiRow.show_on_qr_menu) === 1,
        password_hash_preview: wifiRow.password_hash_preview ? String(wifiRow.password_hash_preview) : null,
      };
    }

    const permRows = this.sqlite.prepare('SELECT * FROM permissions ORDER BY rowid ASC').all() as Array<Record<string, unknown>>;
    if (permRows.length > 0) {
      db.permissions = permRows.map((r) => ({
        key: String(r.key),
        group: String(r.perm_group),
        description: String(r.description),
      }));
    }

    const roleRows = this.sqlite.prepare('SELECT * FROM roles ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    if (roleRows.length > 0) {
      db.roles = roleRows.map((r) => ({
        id: Number(r.id),
        uuid: String(r.uuid),
        slug: String(r.slug),
        name: String(r.name),
        description: String(r.description),
        is_system: Number(r.is_system) === 1,
        permission_keys: parseJson<string[]>(String(r.permission_keys_json), []),
      }));
    }

    db.users = (this.sqlite.prepare('SELECT * FROM users ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      company_id: r.company_id !== null && r.company_id !== undefined ? Number(r.company_id) : undefined,
      restaurant_id: Number(r.restaurant_id),
      default_branch_id: r.default_branch_id !== null && r.default_branch_id !== undefined ? Number(r.default_branch_id) : null,
      name: String(r.name),
      email: String(r.email),
      phone: r.phone ? String(r.phone) : null,
      password_hash: String(r.password_hash),
      pin_hash: r.pin_hash ? String(r.pin_hash) : null,
      is_owner: Number(r.is_owner) === 1,
      is_active: Number(r.is_active) === 1,
      last_login_at: r.last_login_at ? String(r.last_login_at) : null,
      roles: parseJson<StoredUser['roles']>(String(r.roles_json), []),
    }));

    db.sessions = (this.sqlite.prepare('SELECT * FROM sessions ORDER BY created_at ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      token_hash: String(r.token_hash),
      user_id: Number(r.user_id),
      device_name: String(r.device_name),
      created_at: String(r.created_at),
      expires_at: r.expires_at ? String(r.expires_at) : undefined,
    }));

    db.audit_logs = (this.sqlite.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 500').all() as Array<Record<string, unknown>>).map((r): StoredAuditLog => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      user_id: r.user_id !== null && r.user_id !== undefined ? Number(r.user_id) : null,
      branch_id: r.branch_id !== null && r.branch_id !== undefined ? Number(r.branch_id) : null,
      action: String(r.action),
      auditable_type: r.auditable_type ? String(r.auditable_type) : null,
      auditable_id: r.auditable_id ? String(r.auditable_id) : null,
      actor_name: r.actor_name ? String(r.actor_name) : null,
      actor_email: r.actor_email ? String(r.actor_email) : null,
      ip_address: r.ip_address ? String(r.ip_address) : null,
      new_values: r.new_values_json ? parseJson<Record<string, unknown> | null>(String(r.new_values_json), null) : null,
      created_at: String(r.created_at),
    }));

    const allergenRows = this.sqlite.prepare('SELECT * FROM allergens ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    if (allergenRows.length > 0) {
      db.allergens = allergenRows.map((r) => ({
        id: Number(r.id),
        code: String(r.code),
        name: String(r.name),
      }));
    }

    db.menus = (this.sqlite.prepare('SELECT * FROM menus ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      restaurant_id: Number(r.restaurant_id),
      branch_id: r.branch_id !== null && r.branch_id !== undefined ? Number(r.branch_id) : null,
      name: String(r.name),
      description: r.description ? String(r.description) : null,
      is_active: Number(r.is_active) === 1,
      sort_order: Number(r.sort_order),
    }));

    db.menu_categories = (this.sqlite.prepare('SELECT * FROM menu_categories ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      menu_id: Number(r.menu_id),
      parent_id: r.parent_id !== null && r.parent_id !== undefined ? Number(r.parent_id) : null,
      name: String(r.name),
      description: r.description ? String(r.description) : null,
      sort_order: Number(r.sort_order),
      is_active: Number(r.is_active) === 1,
    }));

    const allMods = this.sqlite.prepare('SELECT * FROM modifiers ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const modsByGroup = new Map<number, LocalDatabase['modifier_groups'][number]['modifiers']>();
    for (const m of allMods) {
      const gId = Number(m.modifier_group_id);
      const bucket = modsByGroup.get(gId) ?? [];
      bucket.push({
        id: Number(m.id),
        uuid: String(m.uuid),
        modifier_group_id: gId,
        name: String(m.name),
        price_delta: Number(m.price_delta),
        is_default: Number(m.is_default) === 1,
        is_available: Number(m.is_available) === 1,
        sort_order: Number(m.sort_order),
      });
      modsByGroup.set(gId, bucket);
    }

    db.modifier_groups = (this.sqlite.prepare('SELECT * FROM modifier_groups ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => {
      const id = Number(r.id);
      return {
        id,
        uuid: String(r.uuid),
        restaurant_id: Number(r.restaurant_id),
        name: String(r.name),
        is_required: Number(r.is_required) === 1,
        min_selections: Number(r.min_selections),
        max_selections: Number(r.max_selections),
        is_active: Number(r.is_active) === 1,
        modifiers: modsByGroup.get(id) ?? [],
      };
    });

    const allVariations = this.sqlite.prepare('SELECT * FROM product_variations ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const varsByProduct = new Map<number, LocalDatabase['products'][number]['variations']>();
    for (const v of allVariations) {
      const pId = Number(v.product_id);
      const bucket = varsByProduct.get(pId) ?? [];
      bucket.push({
        id: Number(v.id),
        uuid: String(v.uuid),
        product_id: pId,
        name: String(v.name),
        sku: v.sku ? String(v.sku) : null,
        price: Number(v.price),
        takeaway_price: v.takeaway_price !== null && v.takeaway_price !== undefined ? Number(v.takeaway_price) : null,
        delivery_price: v.delivery_price !== null && v.delivery_price !== undefined ? Number(v.delivery_price) : null,
        is_default: Number(v.is_default) === 1,
        is_available: Number(v.is_available) === 1,
        sort_order: Number(v.sort_order),
      });
      varsByProduct.set(pId, bucket);
    }

    db.products = (this.sqlite.prepare('SELECT * FROM products ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => {
      const id = Number(r.id);
      return {
        id,
        uuid: String(r.uuid),
        restaurant_id: Number(r.restaurant_id),
        category_id: Number(r.category_id),
        name: String(r.name),
        description: r.description ? String(r.description) : null,
        sku: String(r.sku),
        image_data_url: r.image_data_url ? String(r.image_data_url) : null,
        base_price: Number(r.base_price),
        dine_in_price: r.dine_in_price !== null && r.dine_in_price !== undefined ? Number(r.dine_in_price) : null,
        takeaway_price: r.takeaway_price !== null && r.takeaway_price !== undefined ? Number(r.takeaway_price) : null,
        delivery_price: r.delivery_price !== null && r.delivery_price !== undefined ? Number(r.delivery_price) : null,
        tax_rate_override: r.tax_rate_override !== null && r.tax_rate_override !== undefined ? Number(r.tax_rate_override) : null,
        prep_time_minutes: Number(r.prep_time_minutes),
        is_available: Number(r.is_available) === 1,
        is_sold_out: Number(r.is_sold_out) === 1,
        dietary_tags: parseJson<string[]>(String(r.dietary_tags_json), []),
        spice_level: Number(r.spice_level),
        sort_order: Number(r.sort_order),
        variations: varsByProduct.get(id) ?? [],
        modifier_group_ids: parseJson<number[]>(String(r.modifier_group_ids_json), []),
        allergen_ids: parseJson<number[]>(String(r.allergen_ids_json), []),
        kitchen_station_ids: parseJson<number[]>(String(r.kitchen_station_ids_json), []),
        branch_ids: parseJson<number[]>(String(r.branch_ids_json), []),
        schedules: parseJson<LocalDatabase['products'][number]['schedules']>(String(r.schedules_json), []),
      };
    });

    const allGuests = this.sqlite.prepare('SELECT * FROM table_session_guests ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const guestsBySession = new Map<number, LocalDatabase['table_sessions'][number]['guests']>();
    for (const g of allGuests) {
      const sId = Number(g.table_session_id);
      const bucket = guestsBySession.get(sId) ?? [];
      bucket.push({
        id: Number(g.id),
        uuid: String(g.uuid),
        guest_label: String(g.guest_label),
        guest_token_hash: String(g.guest_token_hash),
        is_host: Number(g.is_host) === 1,
        joined_at: String(g.joined_at),
      });
      guestsBySession.set(sId, bucket);
    }

    db.table_sessions = (this.sqlite.prepare('SELECT * FROM table_sessions ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => {
      const id = Number(r.id);
      return {
        id,
        uuid: String(r.uuid),
        branch_id: Number(r.branch_id),
        table_id: Number(r.table_id),
        session_code: String(r.session_code),
        status: String(r.status) as 'active' | 'closed' | 'expired',
        merged_table_ids: parseJson<number[]>(String(r.merged_table_ids_json), []),
        opened_at: String(r.opened_at),
        expires_at: r.expires_at ? String(r.expires_at) : null,
        closed_at: r.closed_at ? String(r.closed_at) : null,
        guests: guestsBySession.get(id) ?? [],
      };
    });

    db.table_reservations = (this.sqlite.prepare('SELECT * FROM table_reservations ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      branch_id: Number(r.branch_id),
      table_id: r.table_id !== null && r.table_id !== undefined ? Number(r.table_id) : null,
      guest_name: String(r.guest_name),
      guest_phone: String(r.guest_phone),
      party_size: Number(r.party_size),
      reserved_for: String(r.reserved_for),
      status: String(r.status) as 'confirmed' | 'seated' | 'cancelled' | 'no_show',
      notes: r.notes ? String(r.notes) : null,
    }));

    db.customer_requests = (this.sqlite.prepare('SELECT * FROM customer_requests ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      branch_id: Number(r.branch_id),
      table_id: Number(r.table_id),
      table_session_id: Number(r.table_session_id),
      session_guest_id: r.session_guest_id !== null && r.session_guest_id !== undefined ? Number(r.session_guest_id) : null,
      request_type: String(r.request_type) as LocalDatabase['customer_requests'][number]['request_type'],
      notes: r.notes ? String(r.notes) : null,
      status: String(r.status) as 'pending' | 'acknowledged' | 'resolved',
      created_at: String(r.created_at),
    }));

    const allOrderMods = this.sqlite.prepare('SELECT * FROM order_item_modifiers ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const modsByOrderItem = new Map<number, LocalDatabase['orders'][number]['items'][number]['modifiers']>();
    for (const m of allOrderMods) {
      const oiId = Number(m.order_item_id);
      const bucket = modsByOrderItem.get(oiId) ?? [];
      bucket.push({
        id: Number(m.id),
        order_item_id: oiId,
        modifier_id: m.modifier_id !== null && m.modifier_id !== undefined ? Number(m.modifier_id) : null,
        modifier_group_name: String(m.modifier_group_name),
        modifier_name: String(m.modifier_name),
        price_delta: Number(m.price_delta),
      });
      modsByOrderItem.set(oiId, bucket);
    }

    const allOrderItems = this.sqlite.prepare('SELECT * FROM order_items ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const itemsByOrder = new Map<number, LocalDatabase['orders'][number]['items']>();
    for (const it of allOrderItems) {
      const oId = Number(it.order_id);
      const id = Number(it.id);
      const bucket = itemsByOrder.get(oId) ?? [];
      bucket.push({
        id,
        uuid: String(it.uuid),
        order_id: oId,
        product_id: it.product_id !== null && it.product_id !== undefined ? Number(it.product_id) : null,
        variation_id: it.variation_id !== null && it.variation_id !== undefined ? Number(it.variation_id) : null,
        kitchen_station_id: it.kitchen_station_id !== null && it.kitchen_station_id !== undefined ? Number(it.kitchen_station_id) : null,
        session_guest_id: it.session_guest_id !== null && it.session_guest_id !== undefined ? Number(it.session_guest_id) : null,
        product_name: String(it.product_name),
        product_sku: String(it.product_sku),
        variation_name: it.variation_name ? String(it.variation_name) : null,
        quantity: Number(it.quantity),
        unit_price: Number(it.unit_price),
        modifiers_total: Number(it.modifiers_total),
        tax_rate: Number(it.tax_rate),
        tax_amount: Number(it.tax_amount),
        line_total: Number(it.line_total),
        notes: it.notes ? String(it.notes) : null,
        status: String(it.status) as LocalDatabase['orders'][number]['items'][number]['status'],
        cancellation_reason: it.cancellation_reason ? String(it.cancellation_reason) : null,
        modifiers: modsByOrderItem.get(id) ?? [],
      });
      itemsByOrder.set(oId, bucket);
    }

    const allOrderHistory = this.sqlite.prepare('SELECT * FROM order_status_history ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const historyByOrder = new Map<number, LocalDatabase['orders'][number]['status_history']>();
    for (const h of allOrderHistory) {
      const oId = Number(h.order_id);
      const bucket = historyByOrder.get(oId) ?? [];
      bucket.push({
        id: Number(h.id),
        order_id: oId,
        changed_by_user_id: h.changed_by_user_id !== null && h.changed_by_user_id !== undefined ? Number(h.changed_by_user_id) : null,
        from_status: h.from_status ? String(h.from_status) : null,
        to_status: String(h.to_status),
        notes: h.notes ? String(h.notes) : null,
        created_at: String(h.created_at),
      });
      historyByOrder.set(oId, bucket);
    }

    db.orders = (this.sqlite.prepare('SELECT * FROM orders ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => {
      const id = Number(r.id);
      return {
        id,
        uuid: String(r.uuid),
        restaurant_id: Number(r.restaurant_id),
        branch_id: Number(r.branch_id),
        table_id: r.table_id !== null && r.table_id !== undefined ? Number(r.table_id) : null,
        table_session_id: r.table_session_id !== null && r.table_session_id !== undefined ? Number(r.table_session_id) : null,
        session_guest_id: r.session_guest_id !== null && r.session_guest_id !== undefined ? Number(r.session_guest_id) : null,
        customer_id: r.customer_id !== null && r.customer_id !== undefined ? Number(r.customer_id) : null,
        created_by_user_id: r.created_by_user_id !== null && r.created_by_user_id !== undefined ? Number(r.created_by_user_id) : null,
        order_number: String(r.order_number),
        order_type: String(r.order_type) as 'dine_in' | 'takeaway' | 'delivery',
        source: String(r.source) as 'qr_menu' | 'pos' | 'waiter',
        status: String(r.status) as LocalDatabase['orders'][number]['status'],
        payment_status: String(r.payment_status) as LocalDatabase['orders'][number]['payment_status'],
        customer_name: r.customer_name ? String(r.customer_name) : null,
        customer_phone: r.customer_phone ? String(r.customer_phone) : null,
        notes: r.notes ? String(r.notes) : null,
        currency_code: String(r.currency_code),
        subtotal: Number(r.subtotal),
        discount_total: Number(r.discount_total),
        coupon_code: r.coupon_code ? String(r.coupon_code) : null,
        tax_total: Number(r.tax_total),
        service_charge_total: Number(r.service_charge_total),
        grand_total: Number(r.grand_total),
        idempotency_key: r.idempotency_key ? String(r.idempotency_key) : null,
        confirmed_at: r.confirmed_at ? String(r.confirmed_at) : null,
        ready_at: r.ready_at ? String(r.ready_at) : null,
        served_at: r.served_at ? String(r.served_at) : null,
        completed_at: r.completed_at ? String(r.completed_at) : null,
        cancelled_at: r.cancelled_at ? String(r.cancelled_at) : null,
        cancellation_reason: r.cancellation_reason ? String(r.cancellation_reason) : null,
        created_at: String(r.created_at),
        items: itemsByOrder.get(id) ?? [],
        status_history: historyByOrder.get(id) ?? [],
      };
    });

    const allKtItems = this.sqlite.prepare('SELECT * FROM kitchen_ticket_items ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const ktItemsByTicket = new Map<number, LocalDatabase['kitchen_tickets'][number]['items']>();
    for (const ti of allKtItems) {
      const ktId = Number(ti.kitchen_ticket_id);
      const bucket = ktItemsByTicket.get(ktId) ?? [];
      bucket.push({
        id: Number(ti.id),
        kitchen_ticket_id: ktId,
        order_item_id: Number(ti.order_item_id),
        status: String(ti.status) as LocalDatabase['kitchen_tickets'][number]['status'],
      });
      ktItemsByTicket.set(ktId, bucket);
    }

    db.kitchen_tickets = (this.sqlite.prepare('SELECT * FROM kitchen_tickets ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => {
      const id = Number(r.id);
      return {
        id,
        uuid: String(r.uuid),
        branch_id: Number(r.branch_id),
        order_id: Number(r.order_id),
        kitchen_station_id: r.kitchen_station_id !== null && r.kitchen_station_id !== undefined ? Number(r.kitchen_station_id) : null,
        ticket_number: String(r.ticket_number),
        status: String(r.status) as LocalDatabase['kitchen_tickets'][number]['status'],
        priority: Number(r.priority),
        assigned_to_user_id: r.assigned_to_user_id !== null && r.assigned_to_user_id !== undefined ? Number(r.assigned_to_user_id) : null,
        started_at: r.started_at ? String(r.started_at) : null,
        ready_at: r.ready_at ? String(r.ready_at) : null,
        served_at: r.served_at ? String(r.served_at) : null,
        bumped_at: r.bumped_at ? String(r.bumped_at) : null,
        recalled_at: r.recalled_at ? String(r.recalled_at) : null,
        created_at: String(r.created_at),
        items: ktItemsByTicket.get(id) ?? [],
      };
    });

    db.cashier_shifts = (this.sqlite.prepare('SELECT * FROM cashier_shifts ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      branch_id: Number(r.branch_id),
      user_id: Number(r.user_id),
      terminal_name: String(r.terminal_name),
      status: String(r.status) as 'open' | 'closed',
      opening_float: Number(r.opening_float),
      expected_cash: Number(r.expected_cash),
      counted_cash: r.counted_cash !== null && r.counted_cash !== undefined ? Number(r.counted_cash) : null,
      cash_variance: r.cash_variance !== null && r.cash_variance !== undefined ? Number(r.cash_variance) : null,
      closing_notes: r.closing_notes ? String(r.closing_notes) : null,
      opened_at: String(r.opened_at),
      closed_at: r.closed_at ? String(r.closed_at) : null,
    }));

    db.cash_drawer_movements = (this.sqlite.prepare('SELECT * FROM cash_drawer_movements ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      cashier_shift_id: Number(r.cashier_shift_id),
      user_id: Number(r.user_id),
      movement_type: String(r.movement_type) as 'cash_in' | 'cash_out',
      amount: Number(r.amount),
      reason: String(r.reason),
      created_at: String(r.created_at),
    }));

    db.payments = (this.sqlite.prepare('SELECT * FROM payments ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      branch_id: Number(r.branch_id),
      order_id: Number(r.order_id),
      cashier_shift_id: r.cashier_shift_id !== null && r.cashier_shift_id !== undefined ? Number(r.cashier_shift_id) : null,
      processed_by_user_id: r.processed_by_user_id !== null && r.processed_by_user_id !== undefined ? Number(r.processed_by_user_id) : null,
      payment_method: String(r.payment_method) as LocalDatabase['payments'][number]['payment_method'],
      amount: Number(r.amount),
      tip_amount: Number(r.tip_amount),
      tendered_amount: r.tendered_amount !== null && r.tendered_amount !== undefined ? Number(r.tendered_amount) : null,
      change_given: Number(r.change_given),
      reference_number: r.reference_number ? String(r.reference_number) : null,
      status: String(r.status) as LocalDatabase['payments'][number]['status'],
      idempotency_key: r.idempotency_key ? String(r.idempotency_key) : null,
      paid_at: String(r.paid_at),
    }));

    db.refunds = (this.sqlite.prepare('SELECT * FROM refunds ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      branch_id: Number(r.branch_id),
      order_id: Number(r.order_id),
      payment_id: Number(r.payment_id),
      cashier_shift_id: r.cashier_shift_id !== null && r.cashier_shift_id !== undefined ? Number(r.cashier_shift_id) : null,
      refunded_by_user_id: Number(r.refunded_by_user_id),
      refund_method: String(r.refund_method) as 'cash' | 'original_method',
      amount: Number(r.amount),
      reason: String(r.reason),
      refunded_at: String(r.refunded_at),
    }));

    db.invoices = (this.sqlite.prepare('SELECT * FROM invoices ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      branch_id: Number(r.branch_id),
      order_id: Number(r.order_id),
      invoice_number: String(r.invoice_number),
      currency_code: String(r.currency_code),
      subtotal: Number(r.subtotal),
      discount_total: Number(r.discount_total),
      tax_total: Number(r.tax_total),
      service_charge_total: Number(r.service_charge_total),
      grand_total: Number(r.grand_total),
      paid_total: Number(r.paid_total),
      snapshot_payload: parseJson<Record<string, unknown>>(String(r.snapshot_payload_json), {}),
      issued_at: String(r.issued_at),
    }));

    db.ingredients = (this.sqlite.prepare('SELECT * FROM ingredients ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      restaurant_id: Number(r.restaurant_id),
      branch_id: Number(r.branch_id),
      name: String(r.name),
      sku: String(r.sku),
      category: String(r.category) as LocalDatabase['ingredients'][number]['category'],
      base_unit: String(r.base_unit) as LocalDatabase['ingredients'][number]['base_unit'],
      current_stock: Number(r.current_stock),
      par_level: Number(r.par_level),
      reorder_point: Number(r.reorder_point),
      unit_cost: Number(r.unit_cost),
      is_active: Number(r.is_active) === 1,
    }));

    const allRecipeItems = this.sqlite.prepare('SELECT * FROM recipe_items ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const itemsByRecipe = new Map<number, LocalDatabase['recipes'][number]['items']>();
    for (const ri of allRecipeItems) {
      const rId = Number(ri.recipe_id);
      const bucket = itemsByRecipe.get(rId) ?? [];
      bucket.push({
        id: Number(ri.id),
        recipe_id: rId,
        ingredient_id: Number(ri.ingredient_id),
        quantity_required: Number(ri.quantity_required),
        unit: String(ri.unit) as LocalDatabase['recipes'][number]['items'][number]['unit'],
        wastage_factor_pct: Number(ri.wastage_factor_pct),
      });
      itemsByRecipe.set(rId, bucket);
    }

    db.recipes = (this.sqlite.prepare('SELECT * FROM recipes ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => {
      const id = Number(r.id);
      return {
        id,
        uuid: String(r.uuid),
        restaurant_id: Number(r.restaurant_id),
        product_id: Number(r.product_id),
        yield_quantity: Number(r.yield_quantity),
        notes: r.notes ? String(r.notes) : null,
        items: itemsByRecipe.get(id) ?? [],
      };
    });

    db.stock_movements = (this.sqlite.prepare('SELECT * FROM stock_movements ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      branch_id: Number(r.branch_id),
      ingredient_id: Number(r.ingredient_id),
      user_id: r.user_id !== null && r.user_id !== undefined ? Number(r.user_id) : null,
      movement_type: String(r.movement_type) as LocalDatabase['stock_movements'][number]['movement_type'],
      quantity_delta: Number(r.quantity_delta),
      balance_after: Number(r.balance_after),
      unit_cost: Number(r.unit_cost),
      reference_type: r.reference_type ? String(r.reference_type) : null,
      reference_id: r.reference_id !== null && r.reference_id !== undefined ? Number(r.reference_id) : null,
      notes: r.notes ? String(r.notes) : null,
      created_at: String(r.created_at),
    }));

    db.wastage_logs = (this.sqlite.prepare('SELECT * FROM wastage_logs ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      branch_id: Number(r.branch_id),
      ingredient_id: Number(r.ingredient_id),
      logged_by_user_id: Number(r.logged_by_user_id),
      quantity: Number(r.quantity),
      reason: String(r.reason) as LocalDatabase['wastage_logs'][number]['reason'],
      estimated_cost: Number(r.estimated_cost),
      notes: r.notes ? String(r.notes) : null,
      logged_at: String(r.logged_at),
    }));

    db.suppliers = (this.sqlite.prepare('SELECT * FROM suppliers ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      restaurant_id: Number(r.restaurant_id),
      name: String(r.name),
      contact_name: r.contact_name ? String(r.contact_name) : null,
      phone: r.phone ? String(r.phone) : null,
      email: r.email ? String(r.email) : null,
      address: r.address ? String(r.address) : null,
      payment_terms: r.payment_terms ? String(r.payment_terms) : null,
      is_active: Number(r.is_active) === 1,
    }));

    const allPoItems = this.sqlite.prepare('SELECT * FROM purchase_order_items ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const itemsByPo = new Map<number, LocalDatabase['purchase_orders'][number]['items']>();
    for (const pi of allPoItems) {
      const poId = Number(pi.purchase_order_id);
      const bucket = itemsByPo.get(poId) ?? [];
      bucket.push({
        id: Number(pi.id),
        purchase_order_id: poId,
        ingredient_id: Number(pi.ingredient_id),
        quantity_ordered: Number(pi.quantity_ordered),
        quantity_received: Number(pi.quantity_received),
        unit_cost: Number(pi.unit_cost),
        line_total: Number(pi.line_total),
      });
      itemsByPo.set(poId, bucket);
    }

    db.purchase_orders = (this.sqlite.prepare('SELECT * FROM purchase_orders ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => {
      const id = Number(r.id);
      return {
        id,
        uuid: String(r.uuid),
        restaurant_id: Number(r.restaurant_id),
        branch_id: Number(r.branch_id),
        supplier_id: Number(r.supplier_id),
        created_by_user_id: Number(r.created_by_user_id),
        po_number: String(r.po_number),
        status: String(r.status) as LocalDatabase['purchase_orders'][number]['status'],
        expected_date: r.expected_date ? String(r.expected_date) : null,
        subtotal: Number(r.subtotal),
        tax_total: Number(r.tax_total),
        grand_total: Number(r.grand_total),
        notes: r.notes ? String(r.notes) : null,
        ordered_at: r.ordered_at ? String(r.ordered_at) : null,
        received_at: r.received_at ? String(r.received_at) : null,
        items: itemsByPo.get(id) ?? [],
      };
    });

    const allGrnItems = this.sqlite.prepare('SELECT * FROM goods_receipt_items ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const itemsByGrn = new Map<number, LocalDatabase['goods_receipts'][number]['items']>();
    for (const gi of allGrnItems) {
      const gId = Number(gi.goods_receipt_id);
      const bucket = itemsByGrn.get(gId) ?? [];
      bucket.push({
        id: Number(gi.id),
        goods_receipt_id: gId,
        purchase_order_item_id: Number(gi.purchase_order_item_id),
        ingredient_id: Number(gi.ingredient_id),
        quantity_received: Number(gi.quantity_received),
        unit_cost: Number(gi.unit_cost),
        batch_number: gi.batch_number ? String(gi.batch_number) : null,
        expiry_date: gi.expiry_date ? String(gi.expiry_date) : null,
      });
      itemsByGrn.set(gId, bucket);
    }

    db.goods_receipts = (this.sqlite.prepare('SELECT * FROM goods_receipts ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => {
      const id = Number(r.id);
      return {
        id,
        uuid: String(r.uuid),
        branch_id: Number(r.branch_id),
        purchase_order_id: Number(r.purchase_order_id),
        received_by_user_id: Number(r.received_by_user_id),
        grn_number: String(r.grn_number),
        supplier_invoice_number: r.supplier_invoice_number ? String(r.supplier_invoice_number) : null,
        notes: r.notes ? String(r.notes) : null,
        received_at: String(r.received_at),
        items: itemsByGrn.get(id) ?? [],
      };
    });

    db.expense_categories = (this.sqlite.prepare('SELECT * FROM expense_categories ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      restaurant_id: Number(r.restaurant_id),
      name: String(r.name),
      code: String(r.code),
      is_system: Number(r.is_system) === 1,
    }));

    db.expenses = (this.sqlite.prepare('SELECT * FROM expenses ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      restaurant_id: Number(r.restaurant_id),
      branch_id: Number(r.branch_id),
      expense_category_id: Number(r.expense_category_id),
      recorded_by_user_id: r.recorded_by_user_id !== null && r.recorded_by_user_id !== undefined ? Number(r.recorded_by_user_id) : null,
      reference_number: r.reference_number ? String(r.reference_number) : null,
      vendor_name: String(r.vendor_name),
      description: String(r.description),
      amount: Number(r.amount),
      payment_method: String(r.payment_method) as LocalDatabase['expenses'][number]['payment_method'],
      incurred_at: String(r.incurred_at),
      notes: r.notes ? String(r.notes) : null,
    }));

    db.staff_profiles = (this.sqlite.prepare('SELECT * FROM staff_profiles ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      user_id: Number(r.user_id),
      branch_id: r.branch_id !== null && r.branch_id !== undefined ? Number(r.branch_id) : null,
      job_title: String(r.job_title),
      employment_type: String(r.employment_type) as LocalDatabase['staff_profiles'][number]['employment_type'],
      pay_basis: String(r.pay_basis) as LocalDatabase['staff_profiles'][number]['pay_basis'],
      base_salary: Number(r.base_salary),
      hourly_rate: Number(r.hourly_rate),
      hired_on: r.hired_on ? String(r.hired_on) : null,
      is_active: Number(r.is_active) === 1,
    }));

    db.staff_attendance_logs = (this.sqlite.prepare('SELECT * FROM staff_attendance_logs ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      branch_id: Number(r.branch_id),
      user_id: Number(r.user_id),
      clock_in_at: String(r.clock_in_at),
      clock_out_at: r.clock_out_at ? String(r.clock_out_at) : null,
      minutes_worked: Number(r.minutes_worked),
      notes: r.notes ? String(r.notes) : null,
    }));

    const allPayrollItems = this.sqlite.prepare('SELECT * FROM payroll_run_items ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const itemsByPayroll = new Map<number, LocalDatabase['payroll_runs'][number]['items']>();
    for (const pi of allPayrollItems) {
      const prId = Number(pi.payroll_run_id);
      const bucket = itemsByPayroll.get(prId) ?? [];
      bucket.push({
        id: Number(pi.id),
        payroll_run_id: prId,
        user_id: Number(pi.user_id),
        staff_name: String(pi.staff_name),
        hours_worked: Number(pi.hours_worked),
        base_pay: Number(pi.base_pay),
        overtime_pay: Number(pi.overtime_pay),
        bonus_pay: Number(pi.bonus_pay),
        deductions: Number(pi.deductions),
        net_pay: Number(pi.net_pay),
      });
      itemsByPayroll.set(prId, bucket);
    }

    db.payroll_runs = (this.sqlite.prepare('SELECT * FROM payroll_runs ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => {
      const id = Number(r.id);
      return {
        id,
        uuid: String(r.uuid),
        restaurant_id: Number(r.restaurant_id),
        branch_id: Number(r.branch_id),
        generated_by_user_id: r.generated_by_user_id !== null && r.generated_by_user_id !== undefined ? Number(r.generated_by_user_id) : null,
        period_label: String(r.period_label),
        period_start: String(r.period_start),
        period_end: String(r.period_end),
        status: String(r.status) as 'draft' | 'approved' | 'paid',
        total_gross: Number(r.total_gross),
        total_deductions: Number(r.total_deductions),
        total_net: Number(r.total_net),
        paid_at: r.paid_at ? String(r.paid_at) : null,
        items: itemsByPayroll.get(id) ?? [],
      };
    });

    db.customers = (this.sqlite.prepare('SELECT * FROM customers ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      restaurant_id: Number(r.restaurant_id),
      name: String(r.name),
      phone: String(r.phone),
      email: r.email ? String(r.email) : null,
      loyalty_points: Number(r.loyalty_points),
      lifetime_spend: Number(r.lifetime_spend),
      visit_count: Number(r.visit_count),
      notes: r.notes ? String(r.notes) : null,
      last_visit_at: r.last_visit_at ? String(r.last_visit_at) : null,
    }));

    db.loyalty_transactions = (this.sqlite.prepare('SELECT * FROM loyalty_transactions ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      customer_id: Number(r.customer_id),
      branch_id: r.branch_id !== null && r.branch_id !== undefined ? Number(r.branch_id) : null,
      order_id: r.order_id !== null && r.order_id !== undefined ? Number(r.order_id) : null,
      type: String(r.type) as 'earn' | 'redeem' | 'adjust',
      points_delta: Number(r.points_delta),
      balance_after: Number(r.balance_after),
      notes: r.notes ? String(r.notes) : null,
      created_at: String(r.created_at),
    }));

    db.coupons = (this.sqlite.prepare('SELECT * FROM coupons ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      restaurant_id: Number(r.restaurant_id),
      code: String(r.code),
      description: String(r.description),
      discount_type: String(r.discount_type) as 'percentage' | 'fixed',
      discount_value: Number(r.discount_value),
      min_order_amount: Number(r.min_order_amount),
      max_discount_amount: r.max_discount_amount !== null && r.max_discount_amount !== undefined ? Number(r.max_discount_amount) : null,
      usage_limit: r.usage_limit !== null && r.usage_limit !== undefined ? Number(r.usage_limit) : null,
      times_used: Number(r.times_used),
      starts_at: r.starts_at ? String(r.starts_at) : null,
      expires_at: r.expires_at ? String(r.expires_at) : null,
      is_active: Number(r.is_active) === 1,
    }));

    db.local_network_configs = (this.sqlite.prepare('SELECT * FROM local_network_configs ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      restaurant_id: Number(r.restaurant_id),
      branch_id: Number(r.branch_id),
      local_domain: String(r.local_domain),
      local_server_ip: String(r.local_server_ip),
      https_port: Number(r.https_port),
      ws_port: Number(r.ws_port),
      mdns_enabled: Number(r.mdns_enabled) === 1,
      split_dns_enabled: Number(r.split_dns_enabled) === 1,
      tls_enabled: Number(r.tls_enabled) === 1,
      ca_common_name: String(r.ca_common_name),
      ca_fingerprint_sha256: String(r.ca_fingerprint_sha256),
      server_cert_expires_at: r.server_cert_expires_at ? String(r.server_cert_expires_at) : null,
      upstream_dns: String(r.upstream_dns),
    }));

    db.registered_lan_devices = (this.sqlite.prepare('SELECT * FROM registered_lan_devices ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      restaurant_id: Number(r.restaurant_id),
      branch_id: Number(r.branch_id),
      device_uuid: String(r.device_uuid),
      device_name: String(r.device_name),
      device_role: String(r.device_role) as LocalDatabase['registered_lan_devices'][number]['device_role'],
      platform: String(r.platform) as LocalDatabase['registered_lan_devices'][number]['platform'],
      lan_ip: r.lan_ip ? String(r.lan_ip) : null,
      user_agent: r.user_agent ? String(r.user_agent) : null,
      is_active: Number(r.is_active) === 1,
      last_seen_at: r.last_seen_at ? String(r.last_seen_at) : null,
      revoked_at: r.revoked_at ? String(r.revoked_at) : null,
    }));

    db.cloud_backups = (this.sqlite.prepare('SELECT * FROM cloud_backups ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      installation_id: Number(r.installation_id),
      backup_filename: String(r.backup_filename),
      file_size_bytes: Number(r.file_size_bytes),
      checksum_sha256: String(r.checksum_sha256),
      is_encrypted: Number(r.is_encrypted) === 1,
      backed_up_at: String(r.backed_up_at),
    }));

    db.cloud_conflicts = (this.sqlite.prepare('SELECT * FROM cloud_conflicts ORDER BY id ASC').all() as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      uuid: String(r.uuid),
      installation_id: Number(r.installation_id),
      mutation_id: String(r.mutation_id),
      entity_type: String(r.entity_type),
      entity_id: Number(r.entity_id),
      action: String(r.action),
      payload: parseJson<Record<string, unknown>>(String(r.payload_json), {}),
      status: String(r.status) as 'pending' | 'applied' | 'conflict',
      conflict_details: r.conflict_details_json
        ? parseJson<LocalDatabase['cloud_conflicts'][number]['conflict_details']>(String(r.conflict_details_json), null)
        : null,
      occurred_at: String(r.occurred_at),
    }));

    this.lastHashes = sliceHashesForDb(db);
    return db;
  }

  private prep(sql: string) {
    const stmt = this.sqlite.prepare(sql);
    return {
      run: (...params: unknown[]) => {
        const safe = params.map((v) => {
          if (v === undefined) return null;
          if (typeof v === 'boolean') return v ? 1 : 0;
          return v as null | number | bigint | string | Uint8Array;
        });
        return stmt.run(...safe);
      },
    };
  }

  private pruneRemoved(table: string, pkCol: string, validPks: Array<number | string>): void {
    const validSet = new Set(validPks);
    const rows = this.sqlite.prepare(`SELECT ${pkCol} AS pk FROM ${table}`).all() as Array<{ pk: number | string }>;
    if (rows.length === 0) return;
    const delStmt = this.prep(`DELETE FROM ${table} WHERE ${pkCol} = ?`);
    for (const row of rows) {
      if (!validSet.has(row.pk)) {
        delStmt.run(row.pk);
      }
    }
  }

  saveDb(db: LocalDatabase, forceAll = false): void {
    ensureCompanyAndIdentity(db);
    const nextHashes = sliceHashesForDb(db);
    const dirty = (key: SliceKey) => forceAll || this.lastHashes[key] !== nextHashes[key];

    runInTransaction(this.sqlite, () => {
      if (dirty('core')) {
        const companiesList: CompanyRecord[] = db.company ? [db.company] : [];
        const upsertCompany = this.prep(`
          INSERT INTO companies (id, uuid, name, legal_name, code, country_code, currency_code, timezone, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            name = excluded.name,
            legal_name = excluded.legal_name,
            code = excluded.code,
            country_code = excluded.country_code,
            currency_code = excluded.currency_code,
            timezone = excluded.timezone,
            status = excluded.status,
            updated_at = excluded.updated_at
        `);
        for (const c of companiesList) {
          upsertCompany.run(
            c.id,
            c.uuid,
            c.name,
            c.legal_name,
            c.code,
            c.country_code,
            c.currency_code,
            c.timezone,
            c.status,
            c.created_at,
            c.updated_at
          );
        }

        if (db.restaurant) {
          const r = db.restaurant;
          this.prep(`
            INSERT INTO restaurants (id, uuid, company_id, name, legal_name, logo_data_url, address_line_1, city, country_code, phone, email, currency_code, currency_symbol, timezone, default_tax_rate, tax_inclusive, service_charge_rate, settings_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              uuid = excluded.uuid,
              company_id = excluded.company_id,
              name = excluded.name,
              legal_name = excluded.legal_name,
              logo_data_url = excluded.logo_data_url,
              address_line_1 = excluded.address_line_1,
              city = excluded.city,
              country_code = excluded.country_code,
              phone = excluded.phone,
              email = excluded.email,
              currency_code = excluded.currency_code,
              currency_symbol = excluded.currency_symbol,
              timezone = excluded.timezone,
              default_tax_rate = excluded.default_tax_rate,
              tax_inclusive = excluded.tax_inclusive,
              service_charge_rate = excluded.service_charge_rate,
              settings_json = excluded.settings_json
          `).run(
            r.id,
            r.uuid,
            r.company_id ?? db.company?.id ?? null,
            r.name,
            r.legal_name,
            r.logo_data_url,
            r.address_line_1,
            r.city,
            r.country_code,
            r.phone,
            r.email,
            r.currency_code,
            r.currency_symbol,
            r.timezone,
            r.default_tax_rate,
            r.tax_inclusive ? 1 : 0,
            r.service_charge_rate,
            JSON.stringify(r.settings)
          );
        }

        const upsertBranch = this.prep(`
          INSERT INTO branches (id, uuid, company_id, restaurant_id, name, code, address, phone, timezone, is_primary, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            company_id = excluded.company_id,
            restaurant_id = excluded.restaurant_id,
            name = excluded.name,
            code = excluded.code,
            address = excluded.address,
            phone = excluded.phone,
            timezone = excluded.timezone,
            is_primary = excluded.is_primary,
            is_active = excluded.is_active
        `);
        for (const b of db.branches) {
          upsertBranch.run(
            b.id,
            b.uuid,
            b.company_id ?? db.company?.id ?? null,
            b.restaurant_id,
            b.name,
            b.code,
            b.address,
            b.phone,
            b.timezone,
            b.is_primary ? 1 : 0,
            b.is_active ? 1 : 0
          );
        }

        if (db.installation) {
          const inst = db.installation;
          this.prep(`
            INSERT INTO installation_metadata (id, installation_uuid, company_id, company_uuid, restaurant_uuid, branch_uuid, deployment_mode, app_version, setup_completed, setup_completed_at, cloud_registered, cloud_registered_at)
            VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              installation_uuid = excluded.installation_uuid,
              company_id = excluded.company_id,
              company_uuid = excluded.company_uuid,
              restaurant_uuid = excluded.restaurant_uuid,
              branch_uuid = excluded.branch_uuid,
              deployment_mode = excluded.deployment_mode,
              app_version = excluded.app_version,
              setup_completed = excluded.setup_completed,
              setup_completed_at = excluded.setup_completed_at,
              cloud_registered = excluded.cloud_registered,
              cloud_registered_at = excluded.cloud_registered_at
          `).run(
            inst.installation_uuid,
            inst.company_id ?? db.company?.id ?? null,
            inst.company_uuid ?? db.company?.uuid ?? null,
            inst.restaurant_uuid ?? db.restaurant?.uuid ?? null,
            inst.branch_uuid ?? db.branches.find((b) => b.is_primary)?.uuid ?? db.branches[0]?.uuid ?? null,
            inst.deployment_mode ?? 'standalone',
            inst.app_version,
            inst.setup_completed ? 1 : 0,
            inst.setup_completed_at,
            inst.cloud_registered ? 1 : 0,
            inst.cloud_registered_at
          );
        } else {
          this.sqlite.exec('DELETE FROM installation_metadata');
        }

        this.pruneRemoved('branches', 'id', db.branches.map((b) => b.id));
        this.pruneRemoved('restaurants', 'id', db.restaurant ? [db.restaurant.id] : []);
        this.pruneRemoved('companies', 'id', companiesList.map((c) => c.id));
      }

      if (dirty('rbac')) {
        const upsertPerm = this.prep(`
          INSERT INTO permissions (key, perm_group, description) VALUES (?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET perm_group = excluded.perm_group, description = excluded.description
        `);
        for (const p of db.permissions) {
          upsertPerm.run(p.key, p.group, p.description);
        }

        const upsertRole = this.prep(`
          INSERT INTO roles (id, uuid, slug, name, description, is_system, permission_keys_json)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            slug = excluded.slug,
            name = excluded.name,
            description = excluded.description,
            is_system = excluded.is_system,
            permission_keys_json = excluded.permission_keys_json
        `);
        for (const r of db.roles) {
          upsertRole.run(r.id, r.uuid, r.slug, r.name, r.description, r.is_system ? 1 : 0, JSON.stringify(r.permission_keys));
        }

        const upsertUser = this.prep(`
          INSERT INTO users (id, uuid, company_id, restaurant_id, default_branch_id, name, email, phone, password_hash, pin_hash, is_owner, is_active, last_login_at, roles_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            company_id = excluded.company_id,
            restaurant_id = excluded.restaurant_id,
            default_branch_id = excluded.default_branch_id,
            name = excluded.name,
            email = excluded.email,
            phone = excluded.phone,
            password_hash = excluded.password_hash,
            pin_hash = excluded.pin_hash,
            is_owner = excluded.is_owner,
            is_active = excluded.is_active,
            last_login_at = excluded.last_login_at,
            roles_json = excluded.roles_json
        `);
        for (const u of db.users) {
          upsertUser.run(
            u.id,
            u.uuid,
            u.company_id ?? db.company?.id ?? null,
            u.restaurant_id,
            u.default_branch_id,
            u.name,
            u.email,
            u.phone,
            u.password_hash,
            u.pin_hash,
            u.is_owner ? 1 : 0,
            u.is_active ? 1 : 0,
            u.last_login_at,
            JSON.stringify(u.roles)
          );
        }

        const defaultExpiry = () => new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
        const upsertSession = this.prep(`
          INSERT INTO sessions (token_hash, user_id, device_name, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(token_hash) DO UPDATE SET
            user_id = excluded.user_id,
            device_name = excluded.device_name,
            expires_at = excluded.expires_at
        `);
        for (const s of db.sessions) {
          upsertSession.run(s.token_hash, s.user_id, s.device_name, s.created_at, s.expires_at ?? defaultExpiry());
        }

        this.pruneRemoved('sessions', 'token_hash', db.sessions.map((s) => s.token_hash));
        this.pruneRemoved('users', 'id', db.users.map((u) => u.id));
        this.pruneRemoved('roles', 'id', db.roles.map((r) => r.id));
        this.pruneRemoved('permissions', 'key', db.permissions.map((p) => p.key));
      }

      if (dirty('audit')) {
        const upsertAudit = this.prep(`
          INSERT INTO audit_logs (id, uuid, user_id, branch_id, action, auditable_type, auditable_id, actor_name, actor_email, ip_address, new_values_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            action = excluded.action,
            new_values_json = excluded.new_values_json
        `);
        for (const a of db.audit_logs) {
          upsertAudit.run(
            a.id,
            a.uuid,
            a.user_id,
            a.branch_id,
            a.action,
            a.auditable_type,
            a.auditable_id,
            a.actor_name,
            a.actor_email,
            a.ip_address,
            a.new_values ? JSON.stringify(a.new_values) : null,
            a.created_at
          );
        }
        this.pruneRemoved('audit_logs', 'id', db.audit_logs.map((a) => a.id));
      }

      if (dirty('floorplan')) {
        const upsertFloor = this.prep(`
          INSERT INTO floors (id, uuid, branch_id, name, sort_order, is_active)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            branch_id = excluded.branch_id,
            name = excluded.name,
            sort_order = excluded.sort_order,
            is_active = excluded.is_active
        `);
        for (const f of db.floors) {
          upsertFloor.run(f.id, f.uuid, f.branch_id, f.name, f.sort_order, f.is_active !== false ? 1 : 0);
        }

        const upsertTable = this.prep(`
          INSERT INTO restaurant_tables (id, uuid, branch_id, floor_id, table_number, name, capacity, status, merged_group_uuid, is_active, qr_token, qr_rotated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            branch_id = excluded.branch_id,
            floor_id = excluded.floor_id,
            table_number = excluded.table_number,
            name = excluded.name,
            capacity = excluded.capacity,
            status = excluded.status,
            merged_group_uuid = excluded.merged_group_uuid,
            is_active = excluded.is_active,
            qr_token = excluded.qr_token,
            qr_rotated_at = excluded.qr_rotated_at
        `);
        for (const t of db.tables) {
          upsertTable.run(
            t.id,
            t.uuid,
            t.branch_id,
            t.floor_id,
            t.table_number,
            t.name,
            t.capacity ?? 4,
            t.status ?? 'available',
            t.merged_group_uuid ?? null,
            t.is_active !== false ? 1 : 0,
            t.qr_token,
            t.qr_rotated_at ?? null
          );
        }

        const upsertStation = this.prep(`
          INSERT INTO kitchen_stations (id, uuid, branch_id, name, code)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            branch_id = excluded.branch_id,
            name = excluded.name,
            code = excluded.code
        `);
        for (const ks of db.kitchen_stations) {
          upsertStation.run(ks.id, ks.uuid, ks.branch_id, ks.name, ks.code);
        }

        if (db.wifi) {
          this.prep(`
            INSERT INTO wifi_settings (branch_id, ssid, password, security_type, show_on_qr_menu, password_hash_preview)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(branch_id) DO UPDATE SET
              ssid = excluded.ssid,
              password = excluded.password,
              security_type = excluded.security_type,
              show_on_qr_menu = excluded.show_on_qr_menu,
              password_hash_preview = excluded.password_hash_preview
          `).run(
            db.wifi.branch_id,
            db.wifi.ssid,
            db.wifi.password ?? '',
            db.wifi.security_type ?? 'WPA2',
            db.wifi.show_on_qr_menu !== false ? 1 : 0,
            db.wifi.password_hash_preview ?? null
          );
          this.pruneRemoved('wifi_settings', 'branch_id', [db.wifi.branch_id]);
        } else {
          this.sqlite.exec('DELETE FROM wifi_settings');
        }

        this.pruneRemoved('kitchen_stations', 'id', db.kitchen_stations.map((s) => s.id));
        this.pruneRemoved('restaurant_tables', 'id', db.tables.map((t) => t.id));
        this.pruneRemoved('floors', 'id', db.floors.map((f) => f.id));
      }

      if (dirty('catalog')) {
        const upsertAllergen = this.prep(`
          INSERT INTO allergens (id, code, name) VALUES (?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET code = excluded.code, name = excluded.name
        `);
        for (const a of db.allergens) {
          upsertAllergen.run(a.id, a.code, a.name);
        }

        const upsertMenu = this.prep(`
          INSERT INTO menus (id, uuid, restaurant_id, branch_id, name, description, is_active, sort_order)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            restaurant_id = excluded.restaurant_id,
            branch_id = excluded.branch_id,
            name = excluded.name,
            description = excluded.description,
            is_active = excluded.is_active,
            sort_order = excluded.sort_order
        `);
        for (const m of db.menus) {
          upsertMenu.run(m.id, m.uuid, m.restaurant_id, m.branch_id, m.name, m.description, m.is_active ? 1 : 0, m.sort_order);
        }

        const upsertCat = this.prep(`
          INSERT INTO menu_categories (id, uuid, menu_id, parent_id, name, description, sort_order, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            menu_id = excluded.menu_id,
            parent_id = excluded.parent_id,
            name = excluded.name,
            description = excluded.description,
            sort_order = excluded.sort_order,
            is_active = excluded.is_active
        `);
        for (const c of db.menu_categories) {
          upsertCat.run(c.id, c.uuid, c.menu_id, c.parent_id, c.name, c.description, c.sort_order, c.is_active ? 1 : 0);
        }

        const upsertGroup = this.prep(`
          INSERT INTO modifier_groups (id, uuid, restaurant_id, name, is_required, min_selections, max_selections, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            restaurant_id = excluded.restaurant_id,
            name = excluded.name,
            is_required = excluded.is_required,
            min_selections = excluded.min_selections,
            max_selections = excluded.max_selections,
            is_active = excluded.is_active
        `);
        const upsertMod = this.prep(`
          INSERT INTO modifiers (id, uuid, modifier_group_id, name, price_delta, is_default, is_available, sort_order)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            modifier_group_id = excluded.modifier_group_id,
            name = excluded.name,
            price_delta = excluded.price_delta,
            is_default = excluded.is_default,
            is_available = excluded.is_available,
            sort_order = excluded.sort_order
        `);
        const modIds: number[] = [];
        for (const g of db.modifier_groups) {
          upsertGroup.run(g.id, g.uuid, g.restaurant_id, g.name, g.is_required ? 1 : 0, g.min_selections, g.max_selections, g.is_active ? 1 : 0);
          for (const mod of g.modifiers) {
            modIds.push(mod.id);
            upsertMod.run(mod.id, mod.uuid, g.id, mod.name, mod.price_delta, mod.is_default ? 1 : 0, mod.is_available ? 1 : 0, mod.sort_order);
          }
        }

        const upsertProduct = this.prep(`
          INSERT INTO products (id, uuid, restaurant_id, category_id, name, description, sku, image_data_url, base_price, dine_in_price, takeaway_price, delivery_price, tax_rate_override, prep_time_minutes, is_available, is_sold_out, dietary_tags_json, spice_level, sort_order, modifier_group_ids_json, allergen_ids_json, kitchen_station_ids_json, branch_ids_json, schedules_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            restaurant_id = excluded.restaurant_id,
            category_id = excluded.category_id,
            name = excluded.name,
            description = excluded.description,
            sku = excluded.sku,
            image_data_url = excluded.image_data_url,
            base_price = excluded.base_price,
            dine_in_price = excluded.dine_in_price,
            takeaway_price = excluded.takeaway_price,
            delivery_price = excluded.delivery_price,
            tax_rate_override = excluded.tax_rate_override,
            prep_time_minutes = excluded.prep_time_minutes,
            is_available = excluded.is_available,
            is_sold_out = excluded.is_sold_out,
            dietary_tags_json = excluded.dietary_tags_json,
            spice_level = excluded.spice_level,
            sort_order = excluded.sort_order,
            modifier_group_ids_json = excluded.modifier_group_ids_json,
            allergen_ids_json = excluded.allergen_ids_json,
            kitchen_station_ids_json = excluded.kitchen_station_ids_json,
            branch_ids_json = excluded.branch_ids_json,
            schedules_json = excluded.schedules_json
        `);
        const upsertVar = this.prep(`
          INSERT INTO product_variations (id, uuid, product_id, name, sku, price, takeaway_price, delivery_price, is_default, is_available, sort_order)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            uuid = excluded.uuid,
            product_id = excluded.product_id,
            name = excluded.name,
            sku = excluded.sku,
            price = excluded.price,
            takeaway_price = excluded.takeaway_price,
            delivery_price = excluded.delivery_price,
            is_default = excluded.is_default,
            is_available = excluded.is_available,
            sort_order = excluded.sort_order
        `);
        const varIds: number[] = [];
        for (const p of db.products) {
          upsertProduct.run(
            p.id,
            p.uuid,
            p.restaurant_id,
            p.category_id,
            p.name,
            p.description,
            p.sku,
            p.image_data_url,
            p.base_price,
            p.dine_in_price,
            p.takeaway_price,
            p.delivery_price,
            p.tax_rate_override,
            p.prep_time_minutes,
            p.is_available ? 1 : 0,
            p.is_sold_out ? 1 : 0,
            JSON.stringify(p.dietary_tags ?? []),
            p.spice_level,
            p.sort_order,
            JSON.stringify(p.modifier_group_ids ?? []),
            JSON.stringify(p.allergen_ids ?? []),
            JSON.stringify(p.kitchen_station_ids ?? []),
            JSON.stringify(p.branch_ids ?? []),
            JSON.stringify(p.schedules ?? [])
          );
          for (const v of p.variations ?? []) {
            varIds.push(v.id);
            upsertVar.run(
              v.id,
              v.uuid,
              p.id,
              v.name,
              v.sku,
              v.price,
              v.takeaway_price,
              v.delivery_price,
              v.is_default ? 1 : 0,
              v.is_available ? 1 : 0,
              v.sort_order
            );
          }
        }

        this.pruneRemoved('product_variations', 'id', varIds);
        this.pruneRemoved('products', 'id', db.products.map((p) => p.id));
        this.pruneRemoved('modifiers', 'id', modIds);
        this.pruneRemoved('modifier_groups', 'id', db.modifier_groups.map((g) => g.id));
        this.pruneRemoved('menu_categories', 'id', db.menu_categories.map((c) => c.id));
        this.pruneRemoved('menus', 'id', db.menus.map((m) => m.id));
        this.pruneRemoved('allergens', 'id', db.allergens.map((a) => a.id));
      }

      if (dirty('guest_sessions')) {
        const upsertTs = this.prep(`
          INSERT INTO table_sessions (id, uuid, branch_id, table_id, session_code, status, merged_table_ids_json, opened_at, expires_at, closed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            branch_id = excluded.branch_id,
            table_id = excluded.table_id,
            status = excluded.status,
            merged_table_ids_json = excluded.merged_table_ids_json,
            expires_at = excluded.expires_at,
            closed_at = excluded.closed_at
        `);
        const upsertGuest = this.prep(`
          INSERT INTO table_session_guests (id, uuid, table_session_id, guest_label, guest_token_hash, is_host, joined_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            guest_label = excluded.guest_label,
            is_host = excluded.is_host
        `);
        const guestIds: number[] = [];
        for (const s of db.table_sessions) {
          upsertTs.run(
            s.id,
            s.uuid,
            s.branch_id,
            s.table_id,
            s.session_code,
            s.status,
            JSON.stringify(s.merged_table_ids ?? []),
            s.opened_at,
            s.expires_at,
            s.closed_at
          );
          for (const g of s.guests) {
            guestIds.push(g.id);
            upsertGuest.run(g.id, g.uuid, s.id, g.guest_label, g.guest_token_hash, g.is_host ? 1 : 0, g.joined_at);
          }
        }

        const upsertRes = this.prep(`
          INSERT INTO table_reservations (id, uuid, branch_id, table_id, guest_name, guest_phone, party_size, reserved_for, status, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            table_id = excluded.table_id,
            guest_name = excluded.guest_name,
            guest_phone = excluded.guest_phone,
            party_size = excluded.party_size,
            reserved_for = excluded.reserved_for,
            status = excluded.status,
            notes = excluded.notes
        `);
        for (const r of db.table_reservations) {
          upsertRes.run(r.id, r.uuid, r.branch_id, r.table_id, r.guest_name, r.guest_phone, r.party_size, r.reserved_for, r.status, r.notes);
        }

        const upsertReq = this.prep(`
          INSERT INTO customer_requests (id, uuid, branch_id, table_id, table_session_id, session_guest_id, request_type, notes, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            notes = excluded.notes
        `);
        for (const cr of db.customer_requests) {
          upsertReq.run(cr.id, cr.uuid, cr.branch_id, cr.table_id, cr.table_session_id, cr.session_guest_id, cr.request_type, cr.notes, cr.status, cr.created_at);
        }

        this.pruneRemoved('customer_requests', 'id', db.customer_requests.map((c) => c.id));
        this.pruneRemoved('table_reservations', 'id', db.table_reservations.map((r) => r.id));
        this.pruneRemoved('table_session_guests', 'id', guestIds);
        this.pruneRemoved('table_sessions', 'id', db.table_sessions.map((s) => s.id));
      }

      if (dirty('orders_kds')) {
        const upsertOrder = this.prep(`
          INSERT INTO orders (id, uuid, restaurant_id, branch_id, table_id, table_session_id, session_guest_id, customer_id, created_by_user_id, order_number, order_type, source, status, payment_status, customer_name, customer_phone, notes, currency_code, subtotal, discount_total, coupon_code, tax_total, service_charge_total, grand_total, idempotency_key, confirmed_at, ready_at, served_at, completed_at, cancelled_at, cancellation_reason, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            customer_id = excluded.customer_id,
            status = excluded.status,
            payment_status = excluded.payment_status,
            customer_name = excluded.customer_name,
            customer_phone = excluded.customer_phone,
            notes = excluded.notes,
            subtotal = excluded.subtotal,
            discount_total = excluded.discount_total,
            coupon_code = excluded.coupon_code,
            tax_total = excluded.tax_total,
            service_charge_total = excluded.service_charge_total,
            grand_total = excluded.grand_total,
            confirmed_at = excluded.confirmed_at,
            ready_at = excluded.ready_at,
            served_at = excluded.served_at,
            completed_at = excluded.completed_at,
            cancelled_at = excluded.cancelled_at,
            cancellation_reason = excluded.cancellation_reason
        `);
        const upsertOrderItem = this.prep(`
          INSERT INTO order_items (id, uuid, order_id, product_id, variation_id, kitchen_station_id, session_guest_id, product_name, product_sku, variation_name, quantity, unit_price, modifiers_total, tax_rate, tax_amount, line_total, notes, status, cancellation_reason)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            quantity = excluded.quantity,
            line_total = excluded.line_total,
            tax_amount = excluded.tax_amount,
            status = excluded.status,
            cancellation_reason = excluded.cancellation_reason
        `);
        const upsertOrderItemMod = this.prep(`
          INSERT INTO order_item_modifiers (id, order_item_id, modifier_id, modifier_group_name, modifier_name, price_delta)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            price_delta = excluded.price_delta
        `);
        const upsertOrderHist = this.prep(`
          INSERT INTO order_status_history (id, order_id, changed_by_user_id, from_status, to_status, notes, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            to_status = excluded.to_status,
            notes = excluded.notes
        `);

        const orderItemIds: number[] = [];
        const orderItemModIds: number[] = [];
        const orderHistIds: number[] = [];
        for (const o of db.orders) {
          upsertOrder.run(
            o.id,
            o.uuid,
            o.restaurant_id,
            o.branch_id,
            o.table_id,
            o.table_session_id,
            o.session_guest_id,
            o.customer_id ?? null,
            o.created_by_user_id,
            o.order_number,
            o.order_type,
            o.source,
            o.status,
            o.payment_status,
            o.customer_name,
            o.customer_phone,
            o.notes,
            o.currency_code,
            o.subtotal,
            o.discount_total,
            o.coupon_code ?? null,
            o.tax_total,
            o.service_charge_total,
            o.grand_total,
            o.idempotency_key,
            o.confirmed_at,
            o.ready_at,
            o.served_at,
            o.completed_at,
            o.cancelled_at,
            o.cancellation_reason,
            o.created_at
          );
          for (const it of o.items) {
            orderItemIds.push(it.id);
            upsertOrderItem.run(
              it.id,
              it.uuid,
              o.id,
              it.product_id,
              it.variation_id,
              it.kitchen_station_id,
              it.session_guest_id,
              it.product_name,
              it.product_sku,
              it.variation_name,
              it.quantity,
              it.unit_price,
              it.modifiers_total,
              it.tax_rate,
              it.tax_amount,
              it.line_total,
              it.notes,
              it.status,
              it.cancellation_reason
            );
            for (const mod of it.modifiers) {
              orderItemModIds.push(mod.id);
              upsertOrderItemMod.run(mod.id, it.id, mod.modifier_id, mod.modifier_group_name, mod.modifier_name, mod.price_delta);
            }
          }
          for (const h of o.status_history) {
            orderHistIds.push(h.id);
            upsertOrderHist.run(h.id, o.id, h.changed_by_user_id, h.from_status, h.to_status, h.notes, h.created_at);
          }
        }

        const upsertKt = this.prep(`
          INSERT INTO kitchen_tickets (id, uuid, branch_id, order_id, kitchen_station_id, ticket_number, status, priority, assigned_to_user_id, started_at, ready_at, served_at, bumped_at, recalled_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            priority = excluded.priority,
            assigned_to_user_id = excluded.assigned_to_user_id,
            started_at = excluded.started_at,
            ready_at = excluded.ready_at,
            served_at = excluded.served_at,
            bumped_at = excluded.bumped_at,
            recalled_at = excluded.recalled_at
        `);
        const upsertKtItem = this.prep(`
          INSERT INTO kitchen_ticket_items (id, kitchen_ticket_id, order_item_id, status)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET status = excluded.status
        `);
        const ktItemIds: number[] = [];
        for (const kt of db.kitchen_tickets) {
          upsertKt.run(
            kt.id,
            kt.uuid,
            kt.branch_id,
            kt.order_id,
            kt.kitchen_station_id,
            kt.ticket_number,
            kt.status,
            kt.priority,
            kt.assigned_to_user_id ?? null,
            kt.started_at,
            kt.ready_at,
            kt.served_at,
            kt.bumped_at ?? null,
            kt.recalled_at ?? null,
            kt.created_at
          );
          for (const ti of kt.items) {
            ktItemIds.push(ti.id);
            upsertKtItem.run(ti.id, kt.id, ti.order_item_id, ti.status);
          }
        }

        this.pruneRemoved('kitchen_ticket_items', 'id', ktItemIds);
        this.pruneRemoved('kitchen_tickets', 'id', db.kitchen_tickets.map((k) => k.id));
        this.pruneRemoved('order_status_history', 'id', orderHistIds);
        this.pruneRemoved('order_item_modifiers', 'id', orderItemModIds);
        this.pruneRemoved('order_items', 'id', orderItemIds);
        this.pruneRemoved('orders', 'id', db.orders.map((o) => o.id));
      }

      if (dirty('pos_finance')) {
        const upsertShift = this.prep(`
          INSERT INTO cashier_shifts (id, uuid, branch_id, user_id, terminal_name, status, opening_float, expected_cash, counted_cash, cash_variance, closing_notes, opened_at, closed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            expected_cash = excluded.expected_cash,
            counted_cash = excluded.counted_cash,
            cash_variance = excluded.cash_variance,
            closing_notes = excluded.closing_notes,
            closed_at = excluded.closed_at
        `);
        for (const s of db.cashier_shifts) {
          upsertShift.run(s.id, s.uuid, s.branch_id, s.user_id, s.terminal_name, s.status, s.opening_float, s.expected_cash, s.counted_cash, s.cash_variance, s.closing_notes, s.opened_at, s.closed_at);
        }

        const upsertDrawer = this.prep(`
          INSERT INTO cash_drawer_movements (id, uuid, cashier_shift_id, user_id, movement_type, amount, reason, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET amount = excluded.amount, reason = excluded.reason
        `);
        for (const m of db.cash_drawer_movements) {
          upsertDrawer.run(m.id, m.uuid, m.cashier_shift_id, m.user_id, m.movement_type, m.amount, m.reason, m.created_at);
        }

        const upsertPayment = this.prep(`
          INSERT INTO payments (id, uuid, branch_id, order_id, cashier_shift_id, processed_by_user_id, payment_method, amount, tip_amount, tendered_amount, change_given, reference_number, status, idempotency_key, paid_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            reference_number = excluded.reference_number
        `);
        for (const p of db.payments) {
          upsertPayment.run(p.id, p.uuid, p.branch_id, p.order_id, p.cashier_shift_id, p.processed_by_user_id, p.payment_method, p.amount, p.tip_amount, p.tendered_amount, p.change_given, p.reference_number, p.status, p.idempotency_key, p.paid_at);
        }

        const upsertRefund = this.prep(`
          INSERT INTO refunds (id, uuid, branch_id, order_id, payment_id, cashier_shift_id, refunded_by_user_id, refund_method, amount, reason, refunded_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET amount = excluded.amount, reason = excluded.reason
        `);
        for (const r of db.refunds) {
          upsertRefund.run(r.id, r.uuid, r.branch_id, r.order_id, r.payment_id, r.cashier_shift_id, r.refunded_by_user_id, r.refund_method, r.amount, r.reason, r.refunded_at);
        }

        const upsertInvoice = this.prep(`
          INSERT INTO invoices (id, uuid, branch_id, order_id, invoice_number, currency_code, subtotal, discount_total, tax_total, service_charge_total, grand_total, paid_total, snapshot_payload_json, issued_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET paid_total = excluded.paid_total, snapshot_payload_json = excluded.snapshot_payload_json
        `);
        for (const inv of db.invoices) {
          upsertInvoice.run(inv.id, inv.uuid, inv.branch_id, inv.order_id, inv.invoice_number, inv.currency_code, inv.subtotal, inv.discount_total, inv.tax_total, inv.service_charge_total, inv.grand_total, inv.paid_total, JSON.stringify(inv.snapshot_payload), inv.issued_at);
        }

        this.pruneRemoved('invoices', 'id', db.invoices.map((i) => i.id));
        this.pruneRemoved('refunds', 'id', db.refunds.map((r) => r.id));
        this.pruneRemoved('payments', 'id', db.payments.map((p) => p.id));
        this.pruneRemoved('cash_drawer_movements', 'id', db.cash_drawer_movements.map((m) => m.id));
        this.pruneRemoved('cashier_shifts', 'id', db.cashier_shifts.map((s) => s.id));
      }

      if (dirty('inventory')) {
        const upsertIng = this.prep(`
          INSERT INTO ingredients (id, uuid, restaurant_id, branch_id, name, sku, category, base_unit, current_stock, par_level, reorder_point, unit_cost, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            sku = excluded.sku,
            category = excluded.category,
            base_unit = excluded.base_unit,
            current_stock = excluded.current_stock,
            par_level = excluded.par_level,
            reorder_point = excluded.reorder_point,
            unit_cost = excluded.unit_cost,
            is_active = excluded.is_active
        `);
        for (const i of db.ingredients) {
          upsertIng.run(i.id, i.uuid, i.restaurant_id, i.branch_id, i.name, i.sku, i.category, i.base_unit, i.current_stock, i.par_level, i.reorder_point, i.unit_cost, i.is_active ? 1 : 0);
        }

        const upsertRecipe = this.prep(`
          INSERT INTO recipes (id, uuid, restaurant_id, product_id, yield_quantity, notes)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET yield_quantity = excluded.yield_quantity, notes = excluded.notes
        `);
        const upsertRecipeItem = this.prep(`
          INSERT INTO recipe_items (id, recipe_id, ingredient_id, quantity_required, unit, wastage_factor_pct)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            ingredient_id = excluded.ingredient_id,
            quantity_required = excluded.quantity_required,
            unit = excluded.unit,
            wastage_factor_pct = excluded.wastage_factor_pct
        `);
        const riIds: number[] = [];
        for (const r of db.recipes) {
          upsertRecipe.run(r.id, r.uuid, r.restaurant_id, r.product_id, r.yield_quantity, r.notes);
          for (const ri of r.items) {
            riIds.push(ri.id);
            upsertRecipeItem.run(ri.id, r.id, ri.ingredient_id, ri.quantity_required, ri.unit, ri.wastage_factor_pct);
          }
        }

        const upsertSm = this.prep(`
          INSERT INTO stock_movements (id, uuid, branch_id, ingredient_id, user_id, movement_type, quantity_delta, balance_after, unit_cost, reference_type, reference_id, notes, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET notes = excluded.notes
        `);
        for (const m of db.stock_movements) {
          upsertSm.run(m.id, m.uuid, m.branch_id, m.ingredient_id, m.user_id, m.movement_type, m.quantity_delta, m.balance_after, m.unit_cost, m.reference_type, m.reference_id, m.notes, m.created_at);
        }

        const upsertWastage = this.prep(`
          INSERT INTO wastage_logs (id, uuid, branch_id, ingredient_id, logged_by_user_id, quantity, reason, estimated_cost, notes, logged_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET notes = excluded.notes
        `);
        for (const w of db.wastage_logs) {
          upsertWastage.run(w.id, w.uuid, w.branch_id, w.ingredient_id, w.logged_by_user_id, w.quantity, w.reason, w.estimated_cost, w.notes, w.logged_at);
        }

        const upsertSupplier = this.prep(`
          INSERT INTO suppliers (id, uuid, restaurant_id, name, contact_name, phone, email, address, payment_terms, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            contact_name = excluded.contact_name,
            phone = excluded.phone,
            email = excluded.email,
            address = excluded.address,
            payment_terms = excluded.payment_terms,
            is_active = excluded.is_active
        `);
        for (const s of db.suppliers) {
          upsertSupplier.run(s.id, s.uuid, s.restaurant_id, s.name, s.contact_name, s.phone, s.email, s.address, s.payment_terms, s.is_active ? 1 : 0);
        }

        const upsertPo = this.prep(`
          INSERT INTO purchase_orders (id, uuid, restaurant_id, branch_id, supplier_id, created_by_user_id, po_number, status, expected_date, subtotal, tax_total, grand_total, notes, ordered_at, received_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            subtotal = excluded.subtotal,
            tax_total = excluded.tax_total,
            grand_total = excluded.grand_total,
            notes = excluded.notes,
            ordered_at = excluded.ordered_at,
            received_at = excluded.received_at
        `);
        const upsertPoItem = this.prep(`
          INSERT INTO purchase_order_items (id, purchase_order_id, ingredient_id, quantity_ordered, quantity_received, unit_cost, line_total)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            quantity_received = excluded.quantity_received,
            unit_cost = excluded.unit_cost,
            line_total = excluded.line_total
        `);
        const poItemIds: number[] = [];
        for (const po of db.purchase_orders) {
          upsertPo.run(po.id, po.uuid, po.restaurant_id, po.branch_id, po.supplier_id, po.created_by_user_id, po.po_number, po.status, po.expected_date, po.subtotal, po.tax_total, po.grand_total, po.notes, po.ordered_at, po.received_at);
          for (const pi of po.items) {
            poItemIds.push(pi.id);
            upsertPoItem.run(pi.id, po.id, pi.ingredient_id, pi.quantity_ordered, pi.quantity_received, pi.unit_cost, pi.line_total);
          }
        }

        const upsertGrn = this.prep(`
          INSERT INTO goods_receipts (id, uuid, branch_id, purchase_order_id, received_by_user_id, grn_number, supplier_invoice_number, notes, received_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET notes = excluded.notes
        `);
        const upsertGrnItem = this.prep(`
          INSERT INTO goods_receipt_items (id, goods_receipt_id, purchase_order_item_id, ingredient_id, quantity_received, unit_cost, batch_number, expiry_date)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET quantity_received = excluded.quantity_received
        `);
        const grnItemIds: number[] = [];
        for (const g of db.goods_receipts) {
          upsertGrn.run(g.id, g.uuid, g.branch_id, g.purchase_order_id, g.received_by_user_id, g.grn_number, g.supplier_invoice_number, g.notes, g.received_at);
          for (const gi of g.items) {
            grnItemIds.push(gi.id);
            upsertGrnItem.run(gi.id, g.id, gi.purchase_order_item_id, gi.ingredient_id, gi.quantity_received, gi.unit_cost, gi.batch_number, gi.expiry_date);
          }
        }

        this.pruneRemoved('goods_receipt_items', 'id', grnItemIds);
        this.pruneRemoved('goods_receipts', 'id', db.goods_receipts.map((g) => g.id));
        this.pruneRemoved('purchase_order_items', 'id', poItemIds);
        this.pruneRemoved('purchase_orders', 'id', db.purchase_orders.map((p) => p.id));
        this.pruneRemoved('suppliers', 'id', db.suppliers.map((s) => s.id));
        this.pruneRemoved('wastage_logs', 'id', db.wastage_logs.map((w) => w.id));
        this.pruneRemoved('stock_movements', 'id', db.stock_movements.map((m) => m.id));
        this.pruneRemoved('recipe_items', 'id', riIds);
        this.pruneRemoved('recipes', 'id', db.recipes.map((r) => r.id));
        this.pruneRemoved('ingredients', 'id', db.ingredients.map((i) => i.id));
      }

      if (dirty('expenses_hr')) {
        const upsertEc = this.prep(`
          INSERT INTO expense_categories (id, uuid, restaurant_id, name, code, is_system)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET name = excluded.name, code = excluded.code
        `);
        for (const ec of db.expense_categories) {
          upsertEc.run(ec.id, ec.uuid, ec.restaurant_id, ec.name, ec.code, ec.is_system ? 1 : 0);
        }

        const upsertExp = this.prep(`
          INSERT INTO expenses (id, uuid, restaurant_id, branch_id, expense_category_id, recorded_by_user_id, reference_number, vendor_name, description, amount, payment_method, incurred_at, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET amount = excluded.amount, notes = excluded.notes
        `);
        for (const ex of db.expenses) {
          upsertExp.run(ex.id, ex.uuid, ex.restaurant_id, ex.branch_id, ex.expense_category_id, ex.recorded_by_user_id, ex.reference_number, ex.vendor_name, ex.description, ex.amount, ex.payment_method, ex.incurred_at, ex.notes);
        }

        const upsertSp = this.prep(`
          INSERT INTO staff_profiles (id, uuid, user_id, branch_id, job_title, employment_type, pay_basis, base_salary, hourly_rate, hired_on, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            branch_id = excluded.branch_id,
            job_title = excluded.job_title,
            employment_type = excluded.employment_type,
            pay_basis = excluded.pay_basis,
            base_salary = excluded.base_salary,
            hourly_rate = excluded.hourly_rate,
            hired_on = excluded.hired_on,
            is_active = excluded.is_active
        `);
        for (const sp of db.staff_profiles) {
          upsertSp.run(sp.id, sp.uuid, sp.user_id, sp.branch_id, sp.job_title, sp.employment_type, sp.pay_basis, sp.base_salary, sp.hourly_rate, sp.hired_on, sp.is_active ? 1 : 0);
        }

        const upsertAtt = this.prep(`
          INSERT INTO staff_attendance_logs (id, uuid, branch_id, user_id, clock_in_at, clock_out_at, minutes_worked, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            clock_out_at = excluded.clock_out_at,
            minutes_worked = excluded.minutes_worked,
            notes = excluded.notes
        `);
        for (const att of db.staff_attendance_logs) {
          upsertAtt.run(att.id, att.uuid, att.branch_id, att.user_id, att.clock_in_at, att.clock_out_at, att.minutes_worked, att.notes);
        }

        const upsertPr = this.prep(`
          INSERT INTO payroll_runs (id, uuid, restaurant_id, branch_id, generated_by_user_id, period_label, period_start, period_end, status, total_gross, total_deductions, total_net, paid_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET status = excluded.status, paid_at = excluded.paid_at
        `);
        const upsertPri = this.prep(`
          INSERT INTO payroll_run_items (id, payroll_run_id, user_id, staff_name, hours_worked, base_pay, overtime_pay, bonus_pay, deductions, net_pay)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET net_pay = excluded.net_pay
        `);
        const priIds: number[] = [];
        for (const pr of db.payroll_runs) {
          upsertPr.run(pr.id, pr.uuid, pr.restaurant_id, pr.branch_id, pr.generated_by_user_id, pr.period_label, pr.period_start, pr.period_end, pr.status, pr.total_gross, pr.total_deductions, pr.total_net, pr.paid_at);
          for (const pri of pr.items) {
            priIds.push(pri.id);
            upsertPri.run(pri.id, pr.id, pri.user_id, pri.staff_name, pri.hours_worked, pri.base_pay, pri.overtime_pay, pri.bonus_pay, pri.deductions, pri.net_pay);
          }
        }

        this.pruneRemoved('payroll_run_items', 'id', priIds);
        this.pruneRemoved('payroll_runs', 'id', db.payroll_runs.map((r) => r.id));
        this.pruneRemoved('staff_attendance_logs', 'id', db.staff_attendance_logs.map((a) => a.id));
        this.pruneRemoved('staff_profiles', 'id', db.staff_profiles.map((p) => p.id));
        this.pruneRemoved('expenses', 'id', db.expenses.map((e) => e.id));
        this.pruneRemoved('expense_categories', 'id', db.expense_categories.map((c) => c.id));
      }

      if (dirty('crm')) {
        const upsertCust = this.prep(`
          INSERT INTO customers (id, uuid, restaurant_id, name, phone, email, loyalty_points, lifetime_spend, visit_count, notes, last_visit_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            phone = excluded.phone,
            email = excluded.email,
            loyalty_points = excluded.loyalty_points,
            lifetime_spend = excluded.lifetime_spend,
            visit_count = excluded.visit_count,
            notes = excluded.notes,
            last_visit_at = excluded.last_visit_at
        `);
        for (const c of db.customers) {
          upsertCust.run(c.id, c.uuid, c.restaurant_id, c.name, c.phone, c.email, c.loyalty_points, c.lifetime_spend, c.visit_count, c.notes, c.last_visit_at);
        }

        const upsertLtx = this.prep(`
          INSERT INTO loyalty_transactions (id, uuid, customer_id, branch_id, order_id, type, points_delta, balance_after, notes, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET notes = excluded.notes
        `);
        for (const l of db.loyalty_transactions) {
          upsertLtx.run(l.id, l.uuid, l.customer_id, l.branch_id, l.order_id, l.type, l.points_delta, l.balance_after, l.notes, l.created_at);
        }

        const upsertCoupon = this.prep(`
          INSERT INTO coupons (id, uuid, restaurant_id, code, description, discount_type, discount_value, min_order_amount, max_discount_amount, usage_limit, times_used, starts_at, expires_at, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            times_used = excluded.times_used,
            is_active = excluded.is_active
        `);
        for (const cp of db.coupons) {
          upsertCoupon.run(cp.id, cp.uuid, cp.restaurant_id, cp.code, cp.description, cp.discount_type, cp.discount_value, cp.min_order_amount, cp.max_discount_amount, cp.usage_limit, cp.times_used, cp.starts_at, cp.expires_at, cp.is_active ? 1 : 0);
        }

        this.pruneRemoved('coupons', 'id', db.coupons.map((c) => c.id));
        this.pruneRemoved('loyalty_transactions', 'id', db.loyalty_transactions.map((l) => l.id));
        this.pruneRemoved('customers', 'id', db.customers.map((c) => c.id));
      }

      if (dirty('deployment_cloud')) {
        const upsertNet = this.prep(`
          INSERT INTO local_network_configs (id, uuid, restaurant_id, branch_id, local_domain, local_server_ip, https_port, ws_port, mdns_enabled, split_dns_enabled, tls_enabled, ca_common_name, ca_fingerprint_sha256, server_cert_expires_at, upstream_dns)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            local_domain = excluded.local_domain,
            local_server_ip = excluded.local_server_ip,
            https_port = excluded.https_port,
            ws_port = excluded.ws_port,
            mdns_enabled = excluded.mdns_enabled,
            split_dns_enabled = excluded.split_dns_enabled,
            tls_enabled = excluded.tls_enabled,
            ca_fingerprint_sha256 = excluded.ca_fingerprint_sha256,
            server_cert_expires_at = excluded.server_cert_expires_at,
            upstream_dns = excluded.upstream_dns
        `);
        for (const n of db.local_network_configs) {
          upsertNet.run(n.id, n.uuid, n.restaurant_id, n.branch_id, n.local_domain, n.local_server_ip, n.https_port, n.ws_port, n.mdns_enabled ? 1 : 0, n.split_dns_enabled ? 1 : 0, n.tls_enabled ? 1 : 0, n.ca_common_name, n.ca_fingerprint_sha256, n.server_cert_expires_at, n.upstream_dns);
        }

        const upsertDev = this.prep(`
          INSERT INTO registered_lan_devices (id, uuid, restaurant_id, branch_id, device_uuid, device_name, device_role, platform, lan_ip, user_agent, is_active, last_seen_at, revoked_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            branch_id = excluded.branch_id,
            device_name = excluded.device_name,
            device_role = excluded.device_role,
            platform = excluded.platform,
            lan_ip = excluded.lan_ip,
            user_agent = excluded.user_agent,
            is_active = excluded.is_active,
            last_seen_at = excluded.last_seen_at,
            revoked_at = excluded.revoked_at
        `);
        for (const d of db.registered_lan_devices) {
          upsertDev.run(d.id, d.uuid, d.restaurant_id, d.branch_id, d.device_uuid, d.device_name, d.device_role, d.platform, d.lan_ip, d.user_agent, d.is_active ? 1 : 0, d.last_seen_at, d.revoked_at);
        }

        const upsertCb = this.prep(`
          INSERT INTO cloud_backups (id, uuid, installation_id, backup_filename, file_size_bytes, checksum_sha256, is_encrypted, backed_up_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET checksum_sha256 = excluded.checksum_sha256
        `);
        for (const cb of db.cloud_backups) {
          upsertCb.run(cb.id, cb.uuid, cb.installation_id, cb.backup_filename, cb.file_size_bytes, cb.checksum_sha256, cb.is_encrypted ? 1 : 0, cb.backed_up_at);
        }

        const upsertCc = this.prep(`
          INSERT INTO cloud_conflicts (id, uuid, installation_id, mutation_id, entity_type, entity_id, action, payload_json, status, conflict_details_json, occurred_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            conflict_details_json = excluded.conflict_details_json
        `);
        for (const cc of db.cloud_conflicts) {
          upsertCc.run(cc.id, cc.uuid, cc.installation_id, cc.mutation_id, cc.entity_type, cc.entity_id, cc.action, JSON.stringify(cc.payload), cc.status, cc.conflict_details ? JSON.stringify(cc.conflict_details) : null, cc.occurred_at);
        }

        this.pruneRemoved('cloud_conflicts', 'id', db.cloud_conflicts.map((c) => c.id));
        this.pruneRemoved('cloud_backups', 'id', db.cloud_backups.map((b) => b.id));
        this.pruneRemoved('registered_lan_devices', 'id', db.registered_lan_devices.map((d) => d.id));
        this.pruneRemoved('local_network_configs', 'id', db.local_network_configs.map((n) => n.id));
      }
    });

    this.lastHashes = nextHashes;
  }
}
