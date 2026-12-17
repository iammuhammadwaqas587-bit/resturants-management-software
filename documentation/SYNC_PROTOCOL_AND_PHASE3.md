# Smart Restaurant OS — Phase 3: Sync Protocol, Conflict Resolution & Central Management

## 1. Architectural Overview & Sync Protocol

Smart Restaurant OS operates under a dual-mode hybrid architecture:
- **Mode A (Offline-First Local Branch Installation)**: Runs locally on the restaurant's Windows PC inside an offline-capable SQLite WAL database. Local POS operations, orders, kitchen display, and waitering continue seamlessly without internet dependency.
- **Mode B (Optional Central Cloud Control Plane)**: Periodically synchronizes branch operational data with the central cloud platform when network connectivity is available.

### Outbox / Inbox Durable Synchronization Pattern
1. **Local Outbox Queue**: All mutations (orders, payments, stock movements, inventory adjustments) generated locally are appended to the `sync_outbox` table with a unique `idempotency_key` and schema version.
2. **Batch Transmission**: The background sync worker (`server/lib/syncEngine.ts`) polls pending outbox items and POSTs batches to the central cloud (`/cloud-api/v1/sync/events`) using secure branch credentials (`Branch credentialId.secret`) signed with timestamp nonces and SHA-256 payload digests.
3. **Cloud Acknowledgement**: The cloud validates tenants, prevents replay attacks using single-use nonces (`cloud_branch_nonces`), and deduplicates events via `idempotency_key`. Successfully processed events are acknowledged; failed events are scheduled with exponential backoff.
4. **Command Dispatch & Inbox**: Central cloud commands (such as menu updates, price pushes, or branch settings changes) are queued in `cloud_branch_commands`, pulled by local branches via `/cloud-api/v1/sync/commands`, and applied idempotently via local `sync_inbox`.

---

## 2. Conflict Resolution Policies

To prevent data corruption and race conditions across multi-branch environments, Smart Restaurant OS enforces strict domain-specific conflict rules:
- **Orders (Append-Only / Idempotent Upsert)**: Orders are authoritative at the local branch. When synchronized to the cloud, orders use composite uniqueness (`branch_id + order_uuid`) with idempotent upserts. They are never overwritten by stale state.
- **Catalog & Menu (Versioning & Manual Review)**: Central menu and product price updates published by corporate owners carry a `catalog_version`. If a local branch submits a conflicting product modification while a newer cloud version exists, the system flags a synchronization conflict (`cloud_sync_conflicts`) for manual resolution (`client_wins` vs `server_wins`).
- **Inventory & Stock Levels**: Stock deductions and movements are recorded as discrete delta events. The cloud aggregates inventory balances per branch and triggers automated low-stock alerts when `current_stock <= reorder_point`.

---

## 3. Central Management & Reporting Capabilities

- **Sales Analytics**: Aggregates gross sales, collected revenue, order counts, payment methods, and top-selling items across all branches with date range and branch filters. Supports instant CSV export.
- **Stock & Low-Stock Monitoring**: Real-time visibility into ingredient stock levels across branches with automated alert thresholds.
- **Menu & Price Push**: Corporate owners can update product pricing or availability centrally and push updates to selected branches with delivery status tracking (`pending`, `applied`, `failed`).
- **Monitoring & Audit Logs**: Full audit trail for branch pairing, credential rotation, unpairing, manual sync triggers, and conflict resolutions. Automated alerts for offline branches (heartbeat timeout > 90s).
- **Backup & Hardware Restore**: Scheduled automated backups (`cloud_backups`) with SHA-256 integrity checksums, allowing seamless hardware replacement and state restoration.

---

## 4. Running Automated Tests

To execute the Phase 3 reliability and sync test suite:
```bash
node scripts/test-sync-reliability.cjs
```
All tests verify idempotency deduplication, conflict resolution policies, CSV reporting aggregation, and backup verification.
