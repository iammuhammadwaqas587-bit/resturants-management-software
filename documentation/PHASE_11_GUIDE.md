# SMART RESTAURANT OS — Phase 11 Guide
## Cloud Laravel API, Encrypted Backup/Restore, Transactional Outbox Sync & Conflicts UI

---

## 1. Overview

Phase 11 adds cloud identity registration, offsite encrypted backups with SHA-256 integrity checksums, asynchronous outbox synchronization, and transactional conflict resolution.

---

## 2. Cloud Backup & Sync Architecture

- **Laravel Migrations & Models**:
  - `cloud_installations`, `cloud_backups`, and `cloud_sync_outbox` tables tracking backup snapshots, outbox mutations, and conflict states.
- **Controllers & Endpoints**:
  - `CloudSyncController`:
    - `GET /api/v1/cloud/sync/status`: Reports cloud registration state, last backup timestamp, active backups, and pending synchronization conflicts.
    - `POST /api/v1/cloud/sync/register`: Binds the local installation UUID to the cloud backup authority.
    - `POST /api/v1/cloud/backups`: Generates an encrypted backup archive snapshot with SHA-256 verification checksums.
    - `POST /api/v1/cloud/sync/push`: Asynchronously pushes outbox mutations from local nodes to the cloud.
    - `PATCH /api/v1/cloud/sync/conflicts/{uuid}/resolve`: Manually resolves sync conflicts (`client_wins` vs `server_wins`).

---

## 3. Admin Console (`/cloud-sync`)

- **Cloud Sync & Backups Page (`CloudSyncAndBackupPage.tsx`)**:
  - Live status dashboard showing cloud registration, backup count, and pending conflict alerts.
  - 1-click cloud identity registration and encrypted backup generation.
  - Conflict resolution table with action buttons for keeping local changes or accepting cloud updates.
- **Node Preview Parity & PHPUnit Tests**:
  - Fully implemented in `server.ts` and tested via `CloudSyncAndBackupTest.php`.
