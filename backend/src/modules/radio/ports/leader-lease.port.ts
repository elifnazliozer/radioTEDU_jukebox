// Cluster-wide mutual exclusion for periodic background work. `runExclusive` resolves false
// without running the task when another instance holds the lease (or the lease store is down).
export interface LeaderLease {
  runExclusive(key: string, leaseMs: number, task: () => Promise<void>): Promise<boolean>;
}
