export type ModulePermissionKey =
  | 'dashboard'
  | 'inventory'
  | 'suppliers'
  | 'operations'
  | 'tickets'
  | 'meet'
  | 'users'
  | 'telegram_bot';

export interface ModulePermissionDef {
  key: ModulePermissionKey;
  labelAr: string;
  labelEn: string;
  href: string;
}

export const ALL_MODULE_PERMISSIONS: ModulePermissionDef[] = [
  { key: 'dashboard', labelAr: 'لوحة التحكم', labelEn: 'Dashboard', href: '/' },
  { key: 'inventory', labelAr: 'إدارة المخزون', labelEn: 'Inventory', href: '/inventory' },
  { key: 'suppliers', labelAr: 'الموردين والمشتريات', labelEn: 'Suppliers & Procurement', href: '/suppliers' },
  { key: 'operations', labelAr: 'تقارير العمليات', labelEn: 'Operations Reports', href: '/operations/quantity' },
  { key: 'tickets', labelAr: 'التذاكر', labelEn: 'Tickets', href: '/tickets' },
  { key: 'meet', labelAr: 'تواصل Meet', labelEn: 'Tawasul Meet', href: '/communications' },
  { key: 'users', labelAr: 'إدارة المستخدمين', labelEn: 'Users Management', href: '/' },
  { key: 'telegram_bot', labelAr: 'Zahi agent', labelEn: 'Zahi agent', href: '/' },
];

export const ALL_MODULE_PERMISSION_KEYS: ModulePermissionKey[] = ALL_MODULE_PERMISSIONS.map(
  (m) => m.key
);

const VALID_MODULE_KEY_SET = new Set<string>(ALL_MODULE_PERMISSION_KEYS);

const PERMISSION_ALIAS_MAP: Record<string, ModulePermissionKey> = {
  dashboard: 'dashboard',
  home: 'dashboard',
  inventory: 'inventory',
  suppliers: 'suppliers',
  procurement: 'suppliers',
  operations: 'operations',
  reports_quantity: 'operations',
  reports_packaging: 'operations',
  production: 'operations',
  tickets: 'tickets',
  meet: 'meet',
  communications: 'meet',
  tawasul: 'meet',
  users: 'users',
  telegram_bot: 'telegram_bot',
  telegram: 'telegram_bot',
  zahi_agent: 'telegram_bot',
};

export function normalizePermissions(
  rawPermissions: unknown,
  rawAllowedSections?: unknown
): ModulePermissionKey[] {
  const permArr = Array.isArray(rawPermissions) ? rawPermissions : null;
  const legacyArr = Array.isArray(rawAllowedSections) ? rawAllowedSections : null;

  // Prefer `permissions` when populated (or when legacy array is absent/empty)
  const source =
    permArr !== null && (permArr.length > 0 || !legacyArr || legacyArr.length === 0)
      ? permArr
      : legacyArr ?? [];

  const result: ModulePermissionKey[] = [];
  const seen = new Set<string>();

  for (const raw of source) {
    const clean = String(raw || '').trim().toLowerCase();
    const mapped = PERMISSION_ALIAS_MAP[clean] || (VALID_MODULE_KEY_SET.has(clean) ? (clean as ModulePermissionKey) : null);
    if (mapped && !seen.has(mapped)) {
      seen.add(mapped);
      result.push(mapped);
    }
  }

  return result;
}

/**
 * Converts canonical module permissions back to legacy `allowed_sections` keys
 * so existing DB schemas using either column stay synchronized.
 */
export function toLegacyAllowedSections(permissions: ModulePermissionKey[]): string[] {
  const out = new Set<string>();
  for (const key of permissions) {
    if (key === 'meet') {
      out.add('communications');
    } else if (key === 'operations') {
      out.add('reports_quantity');
      out.add('reports_packaging');
      out.add('production');
    } else if (key === 'users') {
      // Users management permission isn't a standalone route in legacy allowed_sections
      continue;
    } else {
      out.add(key);
    }
  }
  return Array.from(out);
}

export function getPermissionKeyForPath(pathname: string | null | undefined): ModulePermissionKey | null {
  const path = String(pathname || '').trim();
  if (!path || path === '/login' || path.startsWith('/delivery') || path === '/notifications') {
    return null;
  }
  if (path === '/' || path === '/dashboard' || path.startsWith('/dashboard/')) return 'dashboard';
  if (
    path === '/inventory' ||
    path.startsWith('/inventory/') ||
    path === '/operations/inventory' ||
    path.startsWith('/operations/inventory/')
  ) {
    return 'inventory';
  }
  if (
    path === '/operations/quantity' ||
    path.startsWith('/operations/quantity/') ||
    path === '/operations/packaging' ||
    path.startsWith('/operations/packaging/') ||
    path === '/production' ||
    path.startsWith('/production/')
  ) {
    return 'operations';
  }
  if (path === '/tickets' || path.startsWith('/tickets/')) return 'tickets';
  if (path === '/communications' || path.startsWith('/communications/')) return 'meet';
  if (
    path === '/suppliers' ||
    path.startsWith('/suppliers/') ||
    path === '/supplier-discovery' ||
    path.startsWith('/supplier-discovery/')
  ) {
    return 'suppliers';
  }
  return null;
}

export function getHrefForPermissionKey(key: ModulePermissionKey): string {
  const found = ALL_MODULE_PERMISSIONS.find((m) => m.key === key);
  return found ? found.href : '/inventory';
}

export function isAdminRole(role: string | null | undefined): boolean {
  const upper = String(role || '').trim().toUpperCase();
  return upper === 'SUPERADMIN' || upper === 'ADMIN';
}

export function getFirstAllowedHref(
  role: string | null | undefined,
  permissions: unknown,
  allowedSections?: unknown
): string {
  if (isAdminRole(role)) return '/';
  const normalized = normalizePermissions(permissions, allowedSections);
  const routeKeys: ModulePermissionKey[] = ['dashboard', 'inventory', 'meet', 'suppliers', 'operations', 'tickets'];
  // Prefer user's listed order first for route-backed permissions
  for (const p of normalized) {
    if (p !== 'users' && routeKeys.includes(p)) {
      return getHrefForPermissionKey(p);
    }
  }
  if (String(role || '').trim().toLowerCase() === 'finance') {
    return '/inventory';
  }
  return '/inventory';
}
