import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export type ITabLease = {
  docId: string;
  tabId: string;
  leaseId: string;
  ownerId: string;
  expiresAt: number;
  renewedAt: number;
};

const rowToLease = (row: Record<string, unknown>): ITabLease => ({
  docId: String(row.doc_id),
  tabId: String(row.tab_id),
  leaseId: String(row.lease_id),
  ownerId: String(row.owner_id),
  expiresAt: Number(row.expires_at),
  renewedAt: Number(row.renewed_at),
});

export const getLease = (db: DatabaseSync, docId: string, tabId: string): ITabLease | null => {
  const row = db.prepare("SELECT * FROM tab_leases WHERE doc_id = ? AND tab_id = ?").get(docId, tabId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const lease = rowToLease(row);
  if (lease.expiresAt <= Date.now()) {
    db.prepare("DELETE FROM tab_leases WHERE doc_id = ? AND tab_id = ?").run(docId, tabId);
    return null;
  }
  return lease;
};

export const listLeases = (db: DatabaseSync, docId: string) => {
  db.prepare("DELETE FROM tab_leases WHERE doc_id = ? AND expires_at <= ?").run(docId, Date.now());
  const rows = db.prepare("SELECT * FROM tab_leases WHERE doc_id = ? ORDER BY tab_id").all(docId) as Array<Record<string, unknown>>;
  return rows.map(rowToLease);
};

export const acquireLease = (db: DatabaseSync, input: {
  docId: string;
  tabId: string;
  ownerId: string;
  ttlSec?: number;
}): ITabLease => {
  const existing = getLease(db, input.docId, input.tabId);
  if (existing && existing.ownerId !== input.ownerId) {
    throw new Error(
      `tab_lease_conflict: ${input.tabId} owned by ${existing.ownerId} until ${existing.expiresAt}`,
    );
  }
  if (existing) return existing;
  const ttlMs = Math.min(24 * 60 * 60_000, Math.max(10_000, (input.ttlSec ?? 600) * 1000));
  const now = Date.now();
  const lease: ITabLease = {
    docId: input.docId,
    tabId: input.tabId,
    leaseId: `lease-${randomUUID()}`,
    ownerId: input.ownerId,
    expiresAt: now + ttlMs,
    renewedAt: now,
  };
  db.prepare(
    "INSERT INTO tab_leases (doc_id, tab_id, lease_id, owner_id, expires_at, renewed_at) VALUES (?,?,?,?,?,?)",
  ).run(lease.docId, lease.tabId, lease.leaseId, lease.ownerId, lease.expiresAt, lease.renewedAt);
  return lease;
};

export const renewLease = (db: DatabaseSync, input: {
  docId: string;
  tabId: string;
  ownerId: string;
  leaseId?: string;
  ttlSec?: number;
}) => {
  const lease = getLease(db, input.docId, input.tabId);
  if (!lease) throw new Error("lease_not_found");
  if (lease.ownerId !== input.ownerId || (input.leaseId && lease.leaseId !== input.leaseId)) {
    throw new Error("lease_owner_mismatch");
  }
  const ttlMs = Math.min(24 * 60 * 60_000, Math.max(10_000, (input.ttlSec ?? 600) * 1000));
  const now = Date.now();
  const expiresAt = now + ttlMs;
  db.prepare("UPDATE tab_leases SET expires_at = ?, renewed_at = ? WHERE doc_id = ? AND tab_id = ?").run(expiresAt, now, input.docId, input.tabId);
  return { ...lease, expiresAt, renewedAt: now };
};

export const releaseLease = (db: DatabaseSync, input: {
  docId: string;
  tabId: string;
  ownerId: string;
  leaseId?: string;
}) => {
  const lease = getLease(db, input.docId, input.tabId);
  if (!lease) return { released: false };
  if (lease.ownerId !== input.ownerId || (input.leaseId && lease.leaseId !== input.leaseId)) {
    throw new Error("lease_owner_mismatch");
  }
  db.prepare("DELETE FROM tab_leases WHERE doc_id = ? AND tab_id = ?").run(input.docId, input.tabId);
  return { released: true };
};

export const assertTabLeaseAvailable = (
  db: DatabaseSync,
  docId: string,
  tabId: string,
  ownerId: string,
) => {
  const lease = getLease(db, docId, tabId);
  if (lease && lease.ownerId !== ownerId) {
    throw new Error(
      `tab_lease_conflict: ${tabId} owned by ${lease.ownerId} until ${lease.expiresAt}`,
    );
  }
};
