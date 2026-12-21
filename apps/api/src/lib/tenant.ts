/**
 * Multi-tenancy guard (F04-S6). Every repository function that touches tenant-owned data takes a
 * `TenantScope` as its first argument and builds its `where` with `scoped()`, so a query without
 * `orgId` cannot be written by accident:
 *
 *   findById(scope: TenantScope, id: string) {
 *     return prisma.job.findFirst({ where: scoped(scope, { id }) });
 *   }
 *
 * Use `findFirst` / `updateMany` / `deleteMany` with `scoped()` — never `findUnique({ where: { id } })`
 * on tenant data, because a bare id lookup would cross tenants. Cross-tenant lookups yield
 * "not found" (404), never 403, so ids from other tenants are not even confirmed to exist.
 */
export interface TenantScope {
  readonly orgId: string;
}

export function tenantScope(orgId: string): TenantScope {
  if (!orgId) throw new Error('tenantScope requires an orgId');
  return { orgId };
}

/** `where` clause restricted to the scope's organisation. `orgId` always wins over `where.orgId`. */
export function scoped<TWhere extends object>(
  scope: TenantScope,
  where?: TWhere,
): TWhere & { orgId: string } {
  return { ...(where ?? ({} as TWhere)), orgId: scope.orgId };
}
