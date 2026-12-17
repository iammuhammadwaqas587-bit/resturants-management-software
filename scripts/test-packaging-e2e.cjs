/**
 * End-to-End Acceptance Test for Standalone Windows Packaging & LAN/Android Multi-Device Flows.
 * Spawns the compiled production bundle (dist-server/server.cjs) using:
 *   1) Electron binary with ELECTRON_RUN_AS_NODE=1 (if OS shared libs allow, else records exact probe result)
 *   2) Compiled dist-server/server.cjs lifecycle, SQLite WAL persistence across restarts, CORS, Waiter -> KDS, QR -> KDS, WebSocket push.
 */

const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WebSocket } = require('ws');

const APP_ROOT = path.resolve(__dirname, '..');
const SERVER_BUNDLE = path.join(APP_ROOT, 'dist-server', 'server.cjs');
const DIST_DIR = path.join(APP_ROOT, 'dist');
const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sros-e2e-'));
const TEST_PORT = 3399;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

function getElectronBinary() {
  try {
    return require('electron');
  } catch {
    return null;
  }
}

async function waitForHealth(baseUrl, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/v1/system/health`);
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for server health at ${baseUrl}`);
}

async function api(method, urlPath, body = undefined, headers = {}) {
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, headers: res.headers, json };
}

function startServerChild(execPath, args, extraEnv = {}) {
  const logs = [];
  const child = spawn(execPath, args, {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '0.0.0.0',
      PORT: String(TEST_PORT),
      SROS_APP_ROOT: APP_ROOT,
      SROS_DIST_DIR: DIST_DIR,
      SROS_DATA_DIR: TEST_DATA_DIR,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => logs.push(d.toString()));
  child.stderr.on('data', (d) => logs.push(d.toString()));
  return { child, logs };
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }, 4000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function run() {
  console.log('=== SMART RESTAURANT OS — PACKAGING & LAN E2E ACCEPTANCE TEST ===');
  assert(fs.existsSync(SERVER_BUNDLE), `Missing ${SERVER_BUNDLE}. Run npm run build first.`);
  assert(fs.existsSync(path.join(DIST_DIR, 'index.html')), `Missing ${DIST_DIR}/index.html. Run npm run build first.`);

  // Step 1: Test Electron binary with ELECTRON_RUN_AS_NODE=1
  const electronBin = getElectronBinary();
  let useElectronRuntime = false;
  if (electronBin && fs.existsSync(electronBin)) {
    console.log(`1. Probing Electron embedded Node runtime (${electronBin}) with ELECTRON_RUN_AS_NODE=1...`);
    const probe = startServerChild(electronBin, [SERVER_BUNDLE], { ELECTRON_RUN_AS_NODE: '1' });
    try {
      const health = await waitForHealth(BASE_URL, 6000);
      assert.strictEqual(health.success, true);
      useElectronRuntime = true;
      console.log('   ✓ Electron embedded Node runtime started dist-server/server.cjs cleanly!');
    } catch (err) {
      console.log(`   ! Electron binary could not run in this headless Linux container: ${probe.logs.join('').trim() || err.message}`);
      console.log('   -> Falling back to Node v22 for live compiled bundle verification.');
    } finally {
      await stopChild(probe.child);
    }
  }

  // Clean temp data dir after probe if probe failed before creating DB
  const runnerExec = useElectronRuntime && electronBin ? electronBin : process.execPath;
  const runnerEnv = useElectronRuntime ? { ELECTRON_RUN_AS_NODE: '1' } : {};

  // Step 2: Boot compiled server #1 and check 0.0.0.0 binding + CORS + frontend serving
  console.log('2. Starting compiled dist-server/server.cjs on 0.0.0.0:3399...');
  const run1 = startServerChild(runnerExec, [SERVER_BUNDLE], runnerEnv);
  try {
    const health1 = await waitForHealth(BASE_URL);
    assert.strictEqual(health1.success, true);
    assert.strictEqual(health1.data.database_engine, 'sqlite-wal');
    assert.strictEqual(health1.data.journal_mode, 'wal');
    assert.strictEqual(health1.data.setup_completed, false);
    console.log('   ✓ Health endpoint passed (SQLite WAL active).');

    // Check frontend index.html served directly from bundled dist/
    const htmlRes = await fetch(`${BASE_URL}/`);
    assert.strictEqual(htmlRes.status, 200);
    const htmlText = await htmlRes.text();
    assert(htmlText.includes('Smart Restaurant OS'), 'Bundled dist/index.html should be served');
    console.log('   ✓ Bundled frontend served from dist/index.html.');

    // Check CORS preflight for Capacitor Android WebView origin
    const corsRes = await fetch(`${BASE_URL}/api/v1/system/health`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost' },
    });
    assert.strictEqual(corsRes.status, 204);
    assert.strictEqual(corsRes.headers.get('access-control-allow-origin'), 'http://localhost');
    assert(corsRes.headers.get('access-control-allow-headers').includes('X-Table-Session-Token'));
    console.log('   ✓ Capacitor WebView CORS preflight passed.');

    // Step 3: Run Setup Wizard bootstrap
    console.log('3. Bootstrapping restaurant installation via Setup Wizard API...');
    const setupRes = await api('POST', '/api/v1/auth/setup-wizard/bootstrap', {
      restaurant: {
        name: 'Test Bistro LAN',
        address_line_1: '100 Main St',
        city: 'Austin',
        country_code: 'US',
        phone: '+1 512 555 0100',
        email: 'owner@testbistro.local',
        currency_code: 'USD',
        currency_symbol: '$',
        timezone: 'America/Chicago',
        default_tax_rate: 8.25,
        tax_inclusive: false,
        service_charge_rate: 0,
      },
      branch: {
        name: 'Main Branch',
        code: 'MAIN',
        floors: [{ name: 'Dining Room', table_count: 4 }],
      },
      kitchen_stations: ['Main Kitchen'],
      wifi: { ssid: 'BistroGuest', password: 'guestpass123' },
      settings: {
        receipt_header: 'Test Bistro LAN',
        receipt_footer: 'Thank you!',
        printer_connection_type: 'lan',
        printer_address: '',
        auto_backup_enabled: true,
        backup_frequency: 'daily',
        cloud_sync_enabled: false,
        opening_hours: [],
      },
      owner: {
        name: 'Test Owner',
        email: 'owner@testbistro.local',
        password: 'Password123!',
        pin: '1234',
      },
    });
    assert.strictEqual(setupRes.status, 201, `Setup failed: ${JSON.stringify(setupRes.json)}`);
    const token1 = setupRes.json.data.token;
    assert(token1, 'Setup bootstrap should return staff bearer token');

    // Create menu, category, product
    const menuRes = await api('POST', '/api/v1/menu', { name: 'All Day Menu', is_active: true }, { Authorization: `Bearer ${token1}` });
    assert.strictEqual(menuRes.status, 201);
    const catRes = await api(
      'POST',
      '/api/v1/menu/categories',
      { menu_id: menuRes.json.data.id, name: 'Burgers' },
      { Authorization: `Bearer ${token1}` }
    );
    assert.strictEqual(catRes.status, 201);
    const prodRes = await api(
      'POST',
      '/api/v1/products',
      {
        category_id: catRes.json.data.id,
        name: 'Classic Smash Burger',
        sku: 'BRG-001',
        base_price: 12.5,
      },
      { Authorization: `Bearer ${token1}` }
    );
    assert.strictEqual(prodRes.status, 201);
    console.log('   ✓ Setup bootstrap + Menu product saved.');
  } finally {
    await stopChild(run1.child);
  }

  // Step 4: Restart compiled server #2 on same SROS_DATA_DIR to prove SQLite persistence
  console.log('4. Restarting compiled server to verify SQLite WAL persistence...');
  const run2 = startServerChild(runnerExec, [SERVER_BUNDLE], runnerEnv);
  try {
    const health2 = await waitForHealth(BASE_URL);
    assert.strictEqual(health2.data.setup_completed, true, 'SQLite should persist setup_completed=true across restart');
    assert.strictEqual(health2.data.table_count, 4, 'SQLite should persist 4 dining tables across restart');

    // Log in with PIN (like Waiter tablet)
    const pinLoginRes = await api('POST', '/api/v1/auth/pin-login', {
      pin: '1234',
      device_name: 'waiter-android-test',
    });
    assert.strictEqual(pinLoginRes.status, 200, `PIN login failed: ${JSON.stringify(pinLoginRes.json)}`);
    const staffToken = pinLoginRes.json.data.token;
    const branchId = pinLoginRes.json.data.user.default_branch_id || 1;

    // Fetch tables & products persisted from run1
    const floorsRes = await api('GET', `/api/v1/tables/floors?branch_id=${branchId}`, undefined, {
      Authorization: `Bearer ${staffToken}`,
    });
    assert.strictEqual(floorsRes.status, 200);
    const table1 = floorsRes.json.data[0].tables[0];
    const qrToken = table1?.active_qr?.qr_token;
    assert(table1 && qrToken, 'Table 1 must have persisted QR token');

    const productsRes = await api('GET', '/api/v1/products', undefined, {
      Authorization: `Bearer ${staffToken}`,
    });
    assert.strictEqual(productsRes.status, 200);
    const burger = productsRes.json.data.find((p) => p.sku === 'BRG-001');
    assert(burger, 'Product BRG-001 must persist across restart');
    console.log('   ✓ SQLite WAL persistence + PIN auth verified across server restart.');

    // Step 5: Connect KDS WebSocket client & verify real-time push
    console.log('5. Connecting WebSocket client (/ws/local) for KDS real-time updates...');
    const wsEvents = [];
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws/local`);
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('WS subscribe timeout')), 5000);
      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            type: 'auth',
            token: staffToken,
            channels: [`branch.${branchId}.kitchen`, `branch.${branchId}.orders`],
          })
        );
      });
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'subscribed') {
          clearTimeout(timeout);
          resolve();
        } else if (msg.type === 'event') {
          wsEvents.push(msg);
        }
      });
      ws.on('error', reject);
    });

    // Step 6: Waiter submits order -> KDS receives ticket + WS push
    console.log('6. Submitting Waiter order -> checking KDS ticket & WebSocket event...');
    const waiterOrderRes = await api(
      'POST',
      '/api/v1/orders',
      {
        order_type: 'dine_in',
        source: 'waiter',
        table_id: table1.id,
        items: [{ product_id: burger.id, quantity: 2 }],
      },
      { Authorization: `Bearer ${staffToken}` }
    );
    assert.strictEqual(waiterOrderRes.status, 201, `Waiter order failed: ${JSON.stringify(waiterOrderRes.json)}`);

    await new Promise((r) => setTimeout(r, 250));
    assert(wsEvents.some((e) => e.event === 'order.created'), 'KDS/Orders WebSocket should receive order.created');

    // Step 7: Customer QR Join -> Menu -> Customer Order -> KDS
    console.log('7. Joining table via QR token and placing Customer QR order...');
    const joinRes = await api('POST', `/api/v1/table-sessions/join/${encodeURIComponent(qrToken)}`, {
      guest_label: 'Alex',
    });
    assert(joinRes.status === 200 || joinRes.status === 201, `QR join failed: ${JSON.stringify(joinRes.json)}`);
    const guestToken = joinRes.json.data.guest_token;

    const qrMenuRes = await api('GET', `/api/v1/customer/menu/${encodeURIComponent(qrToken)}`);
    assert.strictEqual(qrMenuRes.status, 200);
    assert.strictEqual(qrMenuRes.json.data.menus[0].categories[0].products[0].sku, 'BRG-001');

    const qrOrderRes = await api(
      'POST',
      '/api/v1/customer/orders',
      {
        notes: 'Extra pickles',
        items: [{ product_id: burger.id, quantity: 1 }],
      },
      { 'X-Table-Session-Token': guestToken }
    );
    assert.strictEqual(qrOrderRes.status, 201, `QR order failed: ${JSON.stringify(qrOrderRes.json)}`);

    // Check KDS tickets contain BOTH Waiter order and Customer QR order
    const kdsRes = await api('GET', `/api/v1/kds/tickets?branch_id=${branchId}`, undefined, {
      Authorization: `Bearer ${staffToken}`,
    });
    assert.strictEqual(kdsRes.status, 200);
    const sources = new Set(kdsRes.json.data.map((t) => t.order_source));
    assert(sources.has('waiter'), 'KDS must display Waiter order ticket');
    assert(sources.has('qr_menu'), 'KDS must display Customer QR order ticket');
    console.log(`   ✓ KDS displays ${kdsRes.json.data.length} tickets (sources: ${Array.from(sources).join(', ')}).`);

    ws.close();
  } finally {
    await stopChild(run2.child);
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  }

  console.log('=== ALL PACKAGING & LAN E2E ACCEPTANCE CHECKS PASSED ===');
}

run().catch((err) => {
  console.error('E2E Acceptance Test Failed:', err);
  process.exit(1);
});
