export interface ApiSuccessEnvelope<T> {
  success: true;
  data: T;
  meta?: {
    server_time_utc?: string;
  };
}

export interface ApiErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details?: Record<string, string[] | unknown>;
  };
}

export type ApiEnvelope<T> = ApiSuccessEnvelope<T> | ApiErrorEnvelope;

export interface InstallationInfo {
  installation_uuid: string;
  app_version: string;
  setup_completed: boolean;
  setup_completed_at: string | null;
  cloud_registered: boolean;
}

export interface OpeningHourEntry {
  day: string;
  open: string;
  close: string;
  closed: boolean;
}

export interface RestaurantSettings {
  receipt_header: string;
  receipt_footer: string;
  printer_connection_type: 'lan' | 'usb' | 'none';
  printer_address: string | null;
  customer_registration_required: boolean;
  auto_backup_enabled: boolean;
  backup_frequency: 'hourly' | 'daily' | 'weekly';
  cloud_sync_enabled: boolean;
  opening_hours: OpeningHourEntry[];
}

export interface Branch {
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
}

export interface Restaurant {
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
  settings: RestaurantSettings;
  branches: Branch[];
}

export interface Permission {
  key: string;
  group: string;
  description: string;
}

export interface Role {
  id: number;
  uuid: string;
  slug: string;
  name: string;
  description: string;
  is_system: boolean;
  permissions: Permission[];
}

export interface UserRoleRef {
  id: number;
  slug: string;
  name: string;
  branch_id: number | null;
}

export interface StaffUser {
  id: number;
  uuid: string;
  name: string;
  email: string;
  phone: string | null;
  is_owner: boolean;
  is_active: boolean;
  has_pin: boolean;
  default_branch_id: number | null;
  last_login_at: string | null;
  roles: UserRoleRef[];
  permissions?: string[];
}

export interface AuditLogEntry {
  uuid: string;
  action: string;
  auditable_type: string | null;
  auditable_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  ip_address: string | null;
  new_values: Record<string, unknown> | null;
  created_at: string;
}

export interface SystemHealth {
  status: 'healthy' | 'degraded';
  database_connected: boolean;
  setup_completed: boolean;
  installation_uuid: string | null;
  app_version: string;
  local_mode: boolean;
  runtime_engine: string;
  staff_count: number;
  branch_count: number;
  table_count: number;
  station_count: number;
  uptime_seconds: number;
}

export interface SetupWizardStatus {
  setup_completed: boolean;
  installation_uuid: string | null;
  app_version: string;
}

export interface SetupWizardPayload {
  restaurant: {
    name: string;
    logo_data_url?: string | null;
    address_line_1: string;
    city: string;
    country_code: string;
    phone: string;
    email?: string;
    currency_code: string;
    currency_symbol: string;
    timezone: string;
    default_tax_rate: number;
    tax_inclusive: boolean;
    service_charge_rate: number;
  };
  branch: {
    name: string;
    code: string;
    floors: Array<{ name: string; table_count: number }>;
  };
  kitchen_stations: string[];
  wifi: {
    ssid: string;
    password: string;
  };
  settings: {
    receipt_header: string;
    receipt_footer: string;
    printer_connection_type: 'lan' | 'usb' | 'none';
    printer_address: string;
    auto_backup_enabled: boolean;
    backup_frequency: 'hourly' | 'daily' | 'weekly';
    cloud_sync_enabled: boolean;
    opening_hours: OpeningHourEntry[];
  };
  owner: {
    name: string;
    email: string;
    password: string;
    pin: string;
  };
}

export interface KitchenStation {
  id: number;
  uuid: string;
  branch_id: number;
  name: string;
  code: string;
}

export interface Allergen {
  id: number;
  code: string;
  name: string;
}

export interface MenuCategory {
  id: number;
  uuid: string;
  menu_id: number;
  parent_id: number | null;
  name: string;
  description: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface Menu {
  id: number;
  uuid: string;
  restaurant_id: number;
  branch_id: number | null;
  name: string;
  description: string | null;
  is_active: boolean;
  sort_order: number;
  categories?: MenuCategory[];
}

export interface ProductVariation {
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
}

export interface Modifier {
  id: number;
  uuid: string;
  modifier_group_id: number;
  name: string;
  price_delta: number;
  is_default: boolean;
  is_available: boolean;
  sort_order: number;
}

export interface ModifierGroup {
  id: number;
  uuid: string;
  restaurant_id: number;
  name: string;
  is_required: boolean;
  min_selections: number;
  max_selections: number;
  is_active: boolean;
  modifiers: Modifier[];
}

export interface ProductSchedule {
  day_of_week: number;
  start_time: string;
  end_time: string;
}

export interface Product {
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
  category?: MenuCategory | null;
  variations: ProductVariation[];
  modifier_groups: ModifierGroup[];
  allergens: Allergen[];
  kitchen_station_ids: number[];
  branch_ids: number[];
  schedules: ProductSchedule[];
}

export type TableStatus = 'available' | 'occupied' | 'bill_requested' | 'cleaning' | 'reserved';

export interface TableQrCode {
  qr_token: string;
  is_active: boolean;
  rotated_at: string | null;
}

export interface SessionGuest {
  id: number;
  uuid: string;
  guest_label: string;
  is_host: boolean;
  joined_at: string;
}

export interface TableSession {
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
  guests: SessionGuest[];
}

export interface RestaurantTable {
  id: number;
  uuid: string;
  branch_id: number;
  floor_id: number;
  table_number: string;
  name: string;
  capacity: number;
  status: TableStatus;
  merged_group_uuid: string | null;
  is_active: boolean;
  active_qr: TableQrCode | null;
  active_session: TableSession | null;
}

export interface RestaurantFloor {
  id: number;
  uuid: string;
  branch_id: number;
  name: string;
  sort_order: number;
  is_active: boolean;
  tables: RestaurantTable[];
}

export interface TableReservation {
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
}

export interface WifiSettings {
  branch_id: number;
  ssid: string;
  password: string;
  security_type: 'WPA2' | 'WPA3' | 'nopass';
  show_on_qr_menu: boolean;
}

export type CustomerRequestType = 'waiter' | 'water' | 'cutlery' | 'cleaning' | 'bill' | 'split_bill';

export interface JoinQrResponse {
  restaurant: {
    name: string;
    currency_code: string;
    currency_symbol: string;
  };
  branch: {
    uuid: string;
    name: string;
  };
  table: {
    uuid: string;
    table_number: string;
    name: string;
    floor_name: string | null;
  };
  wifi: {
    ssid: string;
    security_type: 'WPA2' | 'WPA3' | 'nopass';
    password: string | null;
  } | null;
  session: TableSession;
  guest: SessionGuest;
  guest_token: string;
}

export type OrderType = 'dine_in' | 'takeaway' | 'delivery';
export type OrderSource = 'qr_menu' | 'pos' | 'waiter';
export type OrderStatus = 'pending' | 'confirmed' | 'preparing' | 'ready' | 'served' | 'completed' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'partially_paid' | 'paid' | 'refunded';
export type OrderItemStatus = 'queued' | 'preparing' | 'ready' | 'served' | 'cancelled';

export interface OrderItemModifier {
  id: number;
  order_item_id: number;
  modifier_id: number | null;
  modifier_group_name: string;
  modifier_name: string;
  price_delta: number;
}

export interface OrderItem {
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
  status: OrderItemStatus;
  cancellation_reason: string | null;
  modifiers: OrderItemModifier[];
}

export interface OrderStatusHistoryEntry {
  id: number;
  order_id: number;
  changed_by_user_id: number | null;
  from_status: string | null;
  to_status: string;
  notes: string | null;
  created_at: string;
}

export interface KitchenTicketItem {
  id: number;
  kitchen_ticket_id: number;
  order_item_id: number;
  status: OrderItemStatus;
}

export interface KitchenTicket {
  id: number;
  uuid: string;
  branch_id: number;
  order_id: number;
  kitchen_station_id: number | null;
  station_name?: string | null;
  ticket_number: string;
  status: OrderItemStatus;
  priority: number;
  started_at: string | null;
  ready_at: string | null;
  served_at: string | null;
  created_at: string;
  items: KitchenTicketItem[];
}

export interface Order {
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
  order_type: OrderType;
  source: OrderSource;
  status: OrderStatus;
  payment_status: PaymentStatus;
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
  confirmed_at: string | null;
  ready_at: string | null;
  served_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  created_at: string;
  table?: {
    id: number;
    table_number: string;
    name: string;
  } | null;
  paid_total?: number;
  balance_due?: number;
  items: OrderItem[];
  kitchen_tickets: KitchenTicket[];
  status_history: OrderStatusHistoryEntry[];
}

export interface CustomerMenuResponse {
  restaurant: {
    name: string;
    currency_code: string;
    currency_symbol: string;
    default_tax_rate: number;
    tax_inclusive: boolean;
    service_charge_rate: number;
  };
  branch: {
    id: number;
    name: string;
  };
  table: {
    table_number: string;
    name: string;
    floor_name: string | null;
  };
  menus: Array<
    Menu & {
      categories: Array<MenuCategory & { products: Product[] }>;
    }
  >;
}

export interface CustomerServiceRequest {
  id: number;
  uuid: string;
  branch_id: number;
  table_id: number;
  table_session_id: number;
  session_guest_id: number | null;
  table_number: string;
  table_name: string;
  request_type: CustomerRequestType;
  notes: string | null;
  status: 'pending' | 'acknowledged' | 'resolved';
  created_at: string;
}

export type PaymentMethod = 'cash' | 'card' | 'mobile_wallet' | 'bank_transfer' | 'voucher';

export interface CashDrawerMovement {
  id: number;
  uuid: string;
  cashier_shift_id: number;
  user_id: number;
  movement_type: 'cash_in' | 'cash_out';
  amount: number;
  reason: string;
  created_at: string;
}

export interface CashierShift {
  id: number;
  uuid: string;
  branch_id: number;
  user_id: number;
  user?: {
    id: number;
    name: string;
    email: string;
  } | null;
  terminal_name: string;
  status: 'open' | 'closed';
  opening_float: number;
  expected_cash: number;
  counted_cash: number | null;
  cash_variance: number | null;
  closing_notes: string | null;
  opened_at: string;
  closed_at: string | null;
  movements: CashDrawerMovement[];
}

export interface Refund {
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
}

export interface Payment {
  id: number;
  uuid: string;
  branch_id: number;
  order_id: number;
  cashier_shift_id: number | null;
  processed_by_user_id: number | null;
  payment_method: PaymentMethod;
  amount: number;
  tip_amount: number;
  tendered_amount: number | null;
  change_given: number;
  reference_number: string | null;
  status: 'completed' | 'refunded' | 'partially_refunded';
  paid_at: string;
  order?: {
    id: number;
    uuid: string;
    order_number: string;
    grand_total: number;
    payment_status: PaymentStatus;
  } | null;
  refunds?: Refund[];
}

export interface Invoice {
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
  snapshot_payload: {
    restaurant_name?: string;
    address?: string;
    phone?: string;
    receipt_header?: string;
    receipt_footer?: string;
    order_number?: string;
    order_type?: OrderType;
    table_number?: string | null;
    cashier_name?: string;
    items?: OrderItem[];
  };
  issued_at: string;
}

export interface PayOrderResponse {
  payments: Payment[];
  order: Order;
  invoice: Invoice | null;
}

export interface KdsTicketItemDetail {
  id: number;
  order_item_id: number;
  status: OrderItemStatus;
  product_name: string;
  variation_name: string | null;
  quantity: number;
  notes: string | null;
  cancellation_reason: string | null;
  modifiers: Array<{
    modifier_group_name: string;
    modifier_name: string;
  }>;
}

export interface KdsTicket {
  id: number;
  uuid: string;
  branch_id: number;
  order_id: number;
  order_uuid: string | null;
  order_number: string;
  order_type: OrderType;
  order_source: OrderSource;
  customer_name: string | null;
  order_notes: string | null;
  table: {
    id: number;
    table_number: string;
    name: string;
  } | null;
  kitchen_station_id: number | null;
  station_name: string;
  ticket_number: string;
  status: OrderItemStatus;
  priority: number;
  assigned_to_user_id?: number | null;
  started_at: string | null;
  ready_at: string | null;
  served_at: string | null;
  bumped_at?: string | null;
  recalled_at?: string | null;
  created_at: string;
  items: KdsTicketItemDetail[];
}

export interface WaiterFloorTableSnapshot {
  id: number;
  uuid: string;
  table_number: string;
  name: string;
  capacity: number;
  status: TableStatus;
  guest_count: number;
  active_orders_count: number;
  unpaid_total: number;
}

export interface WaiterOverviewResponse {
  ready_orders: Order[];
  pending_requests: CustomerServiceRequest[];
  floors: Array<{
    id: number;
    name: string;
    tables: WaiterFloorTableSnapshot[];
  }>;
}

export interface RealtimeEventMessage {
  type: 'event';
  event: string;
  channel: string;
  payload: Record<string, unknown>;
  server_time_utc: string;
}

export type IngredientCategory = 'produce' | 'meat' | 'dairy' | 'dry_goods' | 'beverage' | 'packaging' | 'other';
export type MeasurementUnit = 'kg' | 'g' | 'l' | 'ml' | 'pcs';
export type IngredientStockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface Ingredient {
  id: number;
  uuid: string;
  restaurant_id: number;
  branch_id: number;
  name: string;
  sku: string;
  category: IngredientCategory;
  base_unit: MeasurementUnit;
  current_stock: number;
  par_level: number;
  reorder_point: number;
  unit_cost: number;
  is_active: boolean;
  stock_status?: IngredientStockStatus;
  stock_value?: number;
}

export interface RecipeItem {
  id: number;
  recipe_id: number;
  ingredient_id: number;
  quantity_required: number;
  unit: MeasurementUnit;
  wastage_factor_pct: number;
  unit_line_cost?: number;
  ingredient?: Ingredient | null;
}

export interface Recipe {
  id: number;
  uuid: string;
  product_id: number;
  product_name: string | null;
  product_price: number;
  yield_quantity: number;
  notes: string | null;
  estimated_cost: number;
  gross_margin_pct: number;
  items: RecipeItem[];
}

export type StockMovementType =
  | 'opening_balance'
  | 'purchase_receipt'
  | 'order_deduction'
  | 'order_void_return'
  | 'adjustment_in'
  | 'adjustment_out'
  | 'wastage';

export interface StockMovement {
  id: number;
  uuid: string;
  branch_id: number;
  ingredient_id: number;
  user_id: number | null;
  movement_type: StockMovementType;
  quantity_delta: number;
  balance_after: number;
  unit_cost: number;
  reference_type: string | null;
  reference_id: number | null;
  notes: string | null;
  created_at: string;
  ingredient?: Ingredient | null;
}

export type WastageReason = 'spoiled' | 'expired' | 'spill' | 'prep_trim' | 'burnt' | 'other';

export interface WastageLog {
  id: number;
  uuid: string;
  branch_id: number;
  ingredient_id: number;
  logged_by_user_id: number;
  quantity: number;
  reason: WastageReason;
  estimated_cost: number;
  notes: string | null;
  logged_at: string;
  ingredient?: Ingredient | null;
}

export interface Supplier {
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
}

export interface PurchaseOrderItem {
  id: number;
  purchase_order_id: number;
  ingredient_id: number;
  quantity_ordered: number;
  quantity_received: number;
  unit_cost: number;
  line_total: number;
  ingredient?: Ingredient | null;
}

export interface GoodsReceiptItem {
  id: number;
  goods_receipt_id: number;
  purchase_order_item_id: number;
  ingredient_id: number;
  quantity_received: number;
  unit_cost: number;
  batch_number: string | null;
  expiry_date: string | null;
  ingredient?: Ingredient | null;
}

export interface GoodsReceipt {
  id: number;
  uuid: string;
  branch_id: number;
  purchase_order_id: number;
  received_by_user_id: number;
  grn_number: string;
  supplier_invoice_number: string | null;
  notes: string | null;
  received_at: string;
  purchase_order?: (PurchaseOrder & { supplier?: Supplier | null }) | null;
  items: GoodsReceiptItem[];
}

export type PurchaseOrderStatus = 'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled';

export interface PurchaseOrder {
  id: number;
  uuid: string;
  restaurant_id: number;
  branch_id: number;
  supplier_id: number;
  created_by_user_id: number;
  po_number: string;
  status: PurchaseOrderStatus;
  expected_date: string | null;
  subtotal: number;
  tax_total: number;
  grand_total: number;
  notes: string | null;
  ordered_at: string | null;
  received_at: string | null;
  supplier?: Supplier | null;
  items: PurchaseOrderItem[];
  receipts?: GoodsReceipt[];
}

export interface ExpenseCategory {
  id: number;
  uuid: string;
  restaurant_id: number;
  name: string;
  code: string;
  is_system: boolean;
}

export interface Expense {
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
  category?: ExpenseCategory | null;
}

export interface StaffProfile {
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
}

export interface StaffProfileOverview {
  user_id: number;
  name: string;
  email: string;
  is_active: boolean;
  default_branch_id: number | null;
  roles: string[];
  profile: StaffProfile | null;
}

export interface StaffAttendanceLog {
  id: number;
  uuid: string;
  branch_id: number;
  user_id: number;
  clock_in_at: string;
  clock_out_at: string | null;
  minutes_worked: number;
  notes: string | null;
  user?: {
    id: number;
    name: string;
    email: string;
  } | null;
}

export interface PayrollItem {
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
}

export interface PayrollRun {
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
  items: PayrollItem[];
}

export interface Customer {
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
}

export interface LoyaltyTransaction {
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
}

export interface Coupon {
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
}

export interface ReportsSummaryResponse {
  period: {
    branch_id: number;
    from: string | null;
    to: string | null;
  };
  sales: {
    order_count: number;
    gross_sales: number;
    discounts_total: number;
    tax_collected: number;
    service_charge_collected: number;
    refunds_total: number;
    net_sales: number;
    avg_order_value: number;
  };
  tenders: Array<{
    payment_method: string;
    count: number;
    amount: number;
    tips: number;
  }>;
  top_products: Array<{
    product_name: string;
    qty_sold: number;
    revenue: number;
  }>;
  costs: {
    recipe_cogs: number;
    wastage_cost: number;
    operating_expenses: number;
    payroll_paid: number;
  };
  pnl: {
    net_sales: number;
    total_costs: number;
    net_profit: number;
    net_margin_pct: number;
  };
}

export interface LocalNetworkConfig {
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
}

export interface RegisteredLanDevice {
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
}

export interface DeploymentTemplates {
  nginx_conf: string;
  corefile: string;
  hosts_entries: string;
  tls_script: string;
}

export interface CloudBackup {
  id: number;
  uuid: string;
  installation_id: number;
  backup_filename: string;
  file_size_bytes: number;
  checksum_sha256: string;
  is_encrypted: boolean;
  backed_up_at: string;
}

export interface CloudConflict {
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
}

export interface CloudSyncStatusResponse {
  installation_uuid: string;
  pairing_status: string;
  cloud_url: string;
  cloud_company_uuid: string | null;
  cloud_branch_uuid: string | null;
  outbox_pending_count: number;
  cloud_registered: boolean;
  cloud_registered_at: string | null;
  last_synced_at: string | null;
  last_sync_error: string | null;
  last_heartbeat_at: string | null;
  backups: CloudBackup[];
  conflicts: CloudConflict[];
}




export interface DeploymentNetworkOverview {
  config: LocalNetworkConfig;
  devices: RegisteredLanDevice[];
  templates: DeploymentTemplates;
}

export interface AndroidFlavor {
  key: 'pos' | 'kds' | 'waiter' | 'customer';
  name: string;
  package_id: string;
  default_route: string;
  orientation: string;
  target_devices: string;
  features: string[];
}

export interface AndroidPackagingResponse {
  flavors: AndroidFlavor[];
  build_guide: {
    step1: string;
    step2: string;
    step3: string;
  };
}

export interface ReleaseCheckItem {
  id: string;
  name: string;
  category: string;
  status: 'passed' | 'ready' | 'warning';
  description: string;
}

export interface ReleaseAuditReport {
  readiness_score: number;
  release_version: string;
  release_tier: string;
  evaluated_at: string;
  installation: {
    installation_uuid: string;
    setup_completed: boolean;
    restaurant_name: string;
    active_branches: number;
    active_staff: number;
    database_connected: boolean;
  };
  compliance: {
    pci_dss_aligned: boolean;
    pci_dss_notes: string;
    offline_first_certified: boolean;
    offline_notes: string;
    commercial_license: string;
  };
  security_checks: ReleaseCheckItem[];
  performance_checks: ReleaseCheckItem[];
  hardware_checks: ReleaseCheckItem[];
}

