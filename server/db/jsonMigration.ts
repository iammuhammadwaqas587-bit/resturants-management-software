import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { RuntimeConfig } from '../config/runtime';
import type { CompanyRecord, LocalDatabase } from '../types/database';

export interface JsonMigrationResult {
  migrated: boolean;
  sourcePath: string | null;
  backupPath: string | null;
  companyCreated: boolean;
}

export function ensureCompanyAndIdentity(db: LocalDatabase): { companyCreated: boolean } {
  let companyCreated = false;
  const nowIso = new Date().toISOString();

  if (!db.company && db.restaurant) {
    const baseCode = (db.branches[0]?.code || db.restaurant.name || 'COMP')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '')
      .slice(0, 12) || 'COMP01';

    const company: CompanyRecord = {
      id: db.restaurant.company_id ?? 1,
      uuid: db.installation?.company_uuid ?? crypto.randomUUID(),
      name: db.restaurant.name,
      legal_name: db.restaurant.legal_name ?? null,
      code: baseCode,
      country_code: db.restaurant.country_code || 'US',
      currency_code: db.restaurant.currency_code || 'USD',
      timezone: db.restaurant.timezone || 'UTC',
      status: 'active',
      created_at: db.installation?.setup_completed_at ?? nowIso,
      updated_at: nowIso,
    };
    db.company = company;
    companyCreated = true;
  }

  if (db.company && db.restaurant) {
    db.restaurant.company_id = db.company.id;
    for (const branch of db.branches) {
      if (!branch.company_id) {
        branch.company_id = db.company.id;
      }
    }
    for (const user of db.users) {
      if (!user.company_id) {
        user.company_id = db.company.id;
      }
    }
  }

  if (db.installation) {
    const primaryBranch = db.branches.find((b) => b.is_primary) ?? db.branches[0] ?? null;
    if (db.company) {
      db.installation.company_id = db.company.id;
      db.installation.company_uuid = db.company.uuid;
    }
    if (db.restaurant) {
      db.installation.restaurant_uuid = db.restaurant.uuid;
    }
    if (primaryBranch) {
      db.installation.branch_uuid = primaryBranch.uuid;
    }
    if (!db.installation.deployment_mode) {
      db.installation.deployment_mode = db.installation.cloud_registered
        ? 'branch_connected'
        : 'standalone';
    }
  }

  return { companyCreated };
}

export function migrateLegacyJsonIfNeeded(
  hasExistingSqliteData: boolean,
  runtimeConfig: RuntimeConfig,
  createEmptyDb: () => LocalDatabase,
  defaultAllergens: LocalDatabase['allergens'],
  defaultPermissions: LocalDatabase['permissions'],
  defaultRoles: LocalDatabase['roles'],
  persistDb: (db: LocalDatabase) => void
): JsonMigrationResult {
  if (hasExistingSqliteData) {
    return {
      migrated: false,
      sourcePath: null,
      backupPath: null,
      companyCreated: false,
    };
  }

  const sourcePath = runtimeConfig.legacyJsonCandidates.find((candidate) => fs.existsSync(candidate)) ?? null;
  if (!sourcePath) {
    return {
      migrated: false,
      sourcePath: null,
      backupPath: null,
      companyCreated: false,
    };
  }

  const raw = fs.readFileSync(sourcePath, 'utf8');
  const parsed = JSON.parse(raw) as Partial<LocalDatabase>;

  const hydrated: LocalDatabase = {
    ...createEmptyDb(),
    ...parsed,
    permissions: parsed.permissions && parsed.permissions.length > 0 ? parsed.permissions : defaultPermissions,
    roles: parsed.roles && parsed.roles.length > 0 ? parsed.roles : defaultRoles,
    allergens: parsed.allergens && parsed.allergens.length > 0 ? parsed.allergens : defaultAllergens,
    branches: parsed.branches ?? [],
    floors: parsed.floors ?? [],
    tables: parsed.tables ?? [],
    kitchen_stations: parsed.kitchen_stations ?? [],
    users: parsed.users ?? [],
    sessions: parsed.sessions ?? [],
    audit_logs: parsed.audit_logs ?? [],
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

  const { companyCreated } = ensureCompanyAndIdentity(hydrated);
  persistDb(hydrated);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(path.dirname(sourcePath), `local-installation.json.migrated.${stamp}.bak`);
  fs.copyFileSync(sourcePath, backupPath);

  return {
    migrated: true,
    sourcePath,
    backupPath,
    companyCreated,
  };
}
