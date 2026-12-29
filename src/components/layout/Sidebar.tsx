"use client";

import { useState, useRef, useSyncExternalStore, type FocusEvent, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useNotification } from '@/components/common/NotificationContext';
import { useLanguage, DEFAULT_USER_PROFILE, translations } from '@/components/common/LanguageContext';
import { useSectionPermissions, type SectionKey } from '@/components/common/SectionPermissionsContext';

const UserProfileModal = dynamic(
  () => import('@/components/common/UserProfileModal'),
  { ssr: false }
);
import {
  Menu,
  X,
  PanelLeft,
  LayoutDashboard,
  ChefHat,
  Package,
  Truck,
  LogOut,
  ClipboardList,
  FileText,
  PackageCheck,
  ChevronDown,
  Ticket,
  Video,
  ShieldCheck,
  Building2,
  BarChart3,
  Repeat,
  ListChecks,
  Activity,
  type LucideIcon,
} from 'lucide-react';
import { useSession, signOut } from 'next-auth/react';
import { notifyOfflineBeforeSignOut } from '@/components/common/UserPresenceHeartbeat';

interface NavSubItem {
  href: string;
  labelKey: string;
  icon: LucideIcon;
  sectionKey?: SectionKey;
  adminOnly?: boolean;
}

interface NavItem {
  href?: string;
  labelKey: string;
  icon: LucideIcon;
  sectionKey?: SectionKey;
  alwaysVisible?: boolean;
  adminOnly?: boolean;
  children?: NavSubItem[];
}

const emptySubscribe = () => () => {};

export default function Sidebar() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const { notifications } = useNotification();
  const { lang: contextLang, currentUser: contextUser, t: contextT, isRtl: contextIsRtl } = useLanguage();
  const { canAccessSection, openPermissionsModal } = useSectionPermissions();
  const isMounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(true);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    'nav.operations': true,
    'nav.techrarSubscriptions': true,
  });
  const [prevPathname, setPrevPathname] = useState(pathname);
  const [tooltip, setTooltip] = useState<{ label: string; top: number; right?: number; left?: number } | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  const toggleGroup = (key: string) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Auto-expand submenu when user navigates to a child page
  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
    if (pathname?.startsWith('/operations')) {
      setOpenGroups((prev) => ({ ...prev, 'nav.operations': true }));
    }
    if (pathname?.startsWith('/subscriptions')) {
      setOpenGroups((prev) => ({ ...prev, 'nav.techrarSubscriptions': true }));
    }
  }

  // Ensure SSR and initial CSR hydration match 100% before applying client-only session/language state
  const lang = isMounted ? contextLang : 'ar';
  const isRtl = isMounted ? contextIsRtl : true;
  const currentUser = isMounted ? contextUser : DEFAULT_USER_PROFILE;
  const activeSession = isMounted ? session : null;
  const t = (key: string) => (isMounted ? contextT(key) : (translations.ar[key] ?? key));
  const pendingCount = isMounted ? notifications.filter(n => n.status === 'pending').length : 0;

  // Check if current user has admin privileges, is inventory, or is staff (strictly after mount to avoid SSR/CSR mismatch)
  const rawRole = activeSession?.user?.role || (activeSession?.user as { role?: string } | undefined)?.role || '';
  const userRole = rawRole.toUpperCase();
  const jobTitleDisplay = (activeSession?.user as { job_title?: string | null } | undefined)?.job_title || '';
  const isInventory = rawRole.toLowerCase() === 'inventory';
  const isFinance = rawRole.toLowerCase() === 'finance';
  const isSuperAdminOrAdmin = userRole === 'SUPERADMIN' || userRole === 'ADMIN';
  const canManageUsers = isSuperAdminOrAdmin || canAccessSection('users');

  // Role display badge: Admin, Finance, Inventory, or Staff
  const userRoleDisplay = activeSession?.user?.role
    ? (isSuperAdminOrAdmin
        ? 'Admin'
        : isFinance
        ? (jobTitleDisplay || 'Finance')
        : isInventory
        ? 'Inventory'
        : (jobTitleDisplay || 'Staff'))
    : null;

  const allNavItems: NavItem[] = [
    { href: '/', labelKey: 'nav.dashboard', icon: LayoutDashboard, sectionKey: 'dashboard' },
    { href: '/techrar-dashboard', labelKey: 'nav.techrarDashboard', icon: BarChart3, adminOnly: true },
    {
      labelKey: 'nav.techrarSubscriptions',
      icon: Repeat,
      adminOnly: true,
      children: [
        { href: '/subscriptions', labelKey: 'nav.techrarSubscriptionsList', icon: ListChecks, adminOnly: true },
        { href: '/subscriptions/operational', labelKey: 'nav.techrarOperational', icon: Activity, adminOnly: true },
      ],
    },
    { href: '/office-360', labelKey: 'nav.office360', icon: Building2, alwaysVisible: true },
    {
      labelKey: 'nav.operations',
      icon: ClipboardList,
      children: [
        { href: '/operations/quantity', labelKey: 'nav.operationsQuantity', icon: FileText, sectionKey: 'operations' },
        { href: '/operations/packaging', labelKey: 'nav.operationsPackaging', icon: PackageCheck, sectionKey: 'operations' },
      ],
    },
    { href: '/production', labelKey: 'nav.production', icon: ChefHat, sectionKey: 'operations' },
    { href: '/inventory', labelKey: 'nav.inventory', icon: Package, sectionKey: 'inventory' },
    { href: '/tickets', labelKey: 'nav.tickets', icon: Ticket, sectionKey: 'tickets' },
    { href: '/communications', labelKey: 'nav.communications', icon: Video, sectionKey: 'meet' },
    { href: '/suppliers', labelKey: 'nav.suppliers', icon: Truck, sectionKey: 'suppliers' },
  ];

  // Strict per-user visibility:
  // - adminOnly items: strictly ADMIN / SUPERADMIN only
  // - ADMIN / SUPERADMIN: all sections visible
  // - Other users: completely hide any section not in allowed_sections
  //   (and hide parent group if no children are allowed)
  const navItems: NavItem[] = allNavItems.reduce<NavItem[]>((acc, item) => {
    if (item.adminOnly) {
      if (isSuperAdminOrAdmin) {
        acc.push(item);
      }
      return acc;
    }
    if (item.alwaysVisible || isSuperAdminOrAdmin) {
      acc.push(item);
      return acc;
    }
    if (item.children) {
      const allowedChildren = item.children.filter(
        (child) => !child.adminOnly && child.sectionKey && canAccessSection(child.sectionKey)
      );
      if (allowedChildren.length > 0) {
        acc.push({ ...item, children: allowedChildren });
      }
      return acc;
    }
    if (item.sectionKey && canAccessSection(item.sectionKey)) {
      acc.push(item);
    }
    return acc;
  }, []);

  const showTooltip = (event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>, label: string) => {
    if (!isCollapsed) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (lang === 'en') {
      setTooltip({ label, top: rect.top + rect.height / 2, left: rect.right + 16 });
    } else {
      setTooltip({ label, top: rect.top + rect.height / 2, right: window.innerWidth - rect.left + 16 });
    }
  };

  const closeDrawer = () => { setIsOpen(false); menuButton.current?.focus(); };
  const currentDisplayName = lang === 'ar' ? currentUser.name_ar : currentUser.name_en;

  // Unconditionally rendered hooks above; do not render sidebar on login or public driver delivery pages
  if (pathname === '/login' || pathname?.startsWith('/delivery')) return null;

  return (
    <>
      {/* Mobile Hamburger Toggle Button */}
      <button
        ref={menuButton}
        onClick={() => setIsOpen(true)}
        aria-expanded={isOpen}
        aria-controls="mobile-navigation"
        className={`md:hidden fixed top-4 ${isRtl ? 'right-4' : 'left-4'} z-40 p-3 bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] rounded-2xl text-white cursor-pointer`}
        aria-label={t('sidebar.openNav')}
      >
        <Menu size={22} />
      </button>

      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/40 z-40"
          onClick={closeDrawer}
        />
      )}

      {/* Mobile Navigation Drawer */}
      <div
        id="mobile-navigation"
        inert={isMounted && !isOpen ? true : undefined}
        aria-hidden={!isOpen}
        onTransitionEnd={(event) => {
          if (isOpen && event.target === event.currentTarget && (event.propertyName === "right" || event.propertyName === "left")) {
            closeButton.current?.focus();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') closeDrawer();
          if (event.key === 'Tab') {
            const controls = event.currentTarget.querySelectorAll<HTMLElement>('a[href], button');
            const first = controls[0];
            const last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
        className={`bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] rounded-2xl md:hidden fixed inset-y-4 z-50 w-80 p-6 flex flex-col justify-between transition-all duration-200 ${
          isRtl
            ? isOpen ? 'right-4' : '-right-96'
            : isOpen ? 'left-4' : '-left-96'
        }`}
      >
        <div>
          <div className="flex justify-between items-center mb-6 pb-4 border-b border-white/20 gap-2">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-white/5 border border-white/20 shrink-0 flex items-center justify-center font-extrabold text-white">Z</div>
              <div>
                <h3 className="font-extrabold text-sm text-white">Zahi Control System</h3>
                <p className="text-[10px] text-white/65 font-semibold">{t('brand.subtitle')}</p>
              </div>
            </div>
            <button
              ref={closeButton}
              onClick={closeDrawer}
              aria-label={t('sidebar.closeNav')}
              className="p-2 rounded-xl hover:bg-white/10 text-white cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>

          <nav className="flex flex-col gap-2" aria-label={t('sidebar.mainMenu')}>
            {navItems.map((item) => {
              const Icon = item.icon;
              const label = t(item.labelKey);

              // Parent with children (e.g., Subscriptions, Operations Reports)
              if (item.children) {
                const isGroupOpen = Boolean(openGroups[item.labelKey]);
                const isParentActive = item.children.some(
                  (child) => pathname === child.href || pathname.startsWith(child.href + '/')
                );

                return (
                  <div key={item.labelKey} className="flex flex-col">
                    <button
                      type="button"
                      onClick={() => toggleGroup(item.labelKey)}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-3 text-sm font-bold rounded-xl transition-colors cursor-pointer border ${
                        isParentActive
                          ? 'bg-white/15 border-white/30 text-white'
                          : 'border-transparent text-white/80 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <Icon className="w-5 h-5 shrink-0" />
                        <span>{label}</span>
                      </div>
                      <ChevronDown
                        size={16}
                        className={`text-white/60 transition-transform duration-200 shrink-0 ${
                          isGroupOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {isGroupOpen && (
                      <div className="flex flex-col gap-1 ms-6 ps-2.5 border-s border-white/20 mt-1 mb-1">
                        {item.children.map((child) => {
                          const isChildActive =
                            child.href === '/subscriptions'
                              ? pathname === '/subscriptions'
                              : pathname === child.href || pathname.startsWith(child.href + '/');
                          const ChildIcon = child.icon;
                          const childLabel = t(child.labelKey);
                          return (
                            <Link
                              key={child.href}
                              href={child.href}
                              onClick={closeDrawer}
                              aria-current={isChildActive ? 'page' : undefined}
                              className={`flex items-center gap-2.5 px-3 py-2 text-xs rounded-lg transition-colors border ${
                                isChildActive
                                  ? 'bg-white/10 text-white font-bold border-r-4 border-white shadow-sm'
                                  : 'border-transparent text-white/70 hover:bg-white/10 hover:text-white font-medium'
                              }`}
                            >
                              <ChildIcon size={14} className="shrink-0 text-white" />
                              <span className="flex-1">{childLabel}</span>
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }

              // Normal single link
              const isActive = pathname === item.href || (item.href !== "/" && pathname.startsWith((item.href || '') + "/"));
              return (
                <Link
                  key={item.href}
                  href={item.href || '#'}
                  onClick={closeDrawer}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex items-center gap-3 px-3 py-3 text-sm font-bold rounded-xl transition-colors cursor-pointer border ${
                    isActive
                      ? 'bg-white/15 border-white/30 text-white'
                      : 'border-transparent text-white/80 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  <span className="flex-1">{label}</span>
                  {item.href === '/notifications' && pendingCount > 0 && (
                    <span className="text-xs bg-white/20 border border-white/30 text-white font-bold px-2 py-0.5 rounded-full">
                      {pendingCount}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Mobile Profile Trigger & Logout */}
        <div className="pt-4 mt-4 border-t border-white/20">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                closeDrawer();
                setIsProfileModalOpen(true);
              }}
              className="flex items-center gap-2.5 text-xs text-white hover:text-white/80 transition-colors cursor-pointer"
            >
              <div className="w-8 h-8 rounded-full bg-white/10 border border-white/20 flex items-center justify-center font-bold text-xs">
                {activeSession?.user?.name
                  ? activeSession.user.name.slice(0, 2).toUpperCase()
                  : currentUser.avatar}
              </div>
              <div className={isRtl ? 'text-right' : 'text-left'}>
                <div className="font-bold">{activeSession?.user?.name || currentDisplayName}</div>
                <div className="text-[10px] text-white/80 font-semibold">
                  {userRoleDisplay ? `الدور: ${userRoleDisplay}` : t('sidebar.userProfile')}
                </div>
              </div>
            </button>
            <span className="w-2.5 h-2.5 rounded-full bg-white animate-pulse" />
          </div>

          {canManageUsers && (
            <button
              type="button"
              onClick={() => {
                closeDrawer();
                openPermissionsModal();
              }}
              className="w-full mt-3 px-3 py-2 text-xs text-sky-200 font-bold bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShieldCheck size={15} className="shrink-0 text-sky-300" />
              <span>صلاحيات المستخدمين</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              closeDrawer();
              notifyOfflineBeforeSignOut();
              sessionStorage.removeItem("welcome_toast_shown");
              signOut({ callbackUrl: "/login" });
            }}
            className="w-full mt-2.5 px-3 py-2 text-xs text-rose-200 font-bold bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut size={14} className="shrink-0 text-rose-300" />
            <span>{t('sidebar.logout')}</span>
          </button>
        </div>
      </div>

      {/* Desktop Main Transparent Sidebar */}
      <aside
        className={`bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] rounded-2xl hidden md:flex flex-col select-none sticky top-6 h-[calc(100vh-3rem)] my-6 ms-4 p-4 shrink-0 z-30 transition-all duration-200 ${
          isCollapsed ? 'w-20 items-center' : 'w-72'
        }`}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setTooltip(null);
            setProfileOpen(false);
          }
        }}
      >
        <div className="w-full pb-4">
          <div className={`flex items-center ${isCollapsed ? 'justify-center flex-col gap-4' : 'justify-between gap-2'}`}>
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-full bg-white/5 border border-white/20 flex items-center justify-center shrink-0 font-extrabold text-lg text-white">
                Z
              </div>
              {!isCollapsed && (
                <div>
                  <h3 className="font-extrabold text-sm leading-tight text-white">Zahi Control System</h3>
                  <div className="text-[10px] text-white/65 font-semibold mt-1 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0" />
                    <span>{t('brand.subtitle')}</span>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setIsCollapsed(!isCollapsed);
                setTooltip(null);
              }}
              className="p-2 rounded-xl hover:bg-white/10 transition-colors cursor-pointer shrink-0 text-white"
              aria-expanded={!isCollapsed}
              aria-controls="desktop-navigation"
              title={isCollapsed ? t('sidebar.expand') : t('sidebar.collapse')}
              aria-label={isCollapsed ? t('sidebar.expand') : t('sidebar.collapse')}
            >
              {isCollapsed ? <Menu size={24} /> : <PanelLeft size={20} />}
            </button>
          </div>
        </div>

        <nav
          id="desktop-navigation"
          className="flex-1 w-full flex flex-col gap-2 overflow-y-auto overflow-x-hidden p-1 glass-scrollbar"
          aria-label={t('sidebar.mainMenu')}
          onScroll={() => setTooltip(null)}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const label = t(item.labelKey);

            // Item with children (e.g., Subscriptions, Operations Reports)
            if (item.children) {
              const isGroupOpen = Boolean(openGroups[item.labelKey]);
              const isParentActive = item.children.some(
                (child) => pathname === child.href || pathname.startsWith(child.href + '/')
              );

              // Collapsed view: icon button that expands sidebar on click
              if (isCollapsed) {
                return (
                  <button
                    key={item.labelKey}
                    type="button"
                    onClick={() => {
                      setIsCollapsed(false);
                      setOpenGroups((prev) => ({ ...prev, [item.labelKey]: true }));
                    }}
                    onMouseEnter={(event) => showTooltip(event, label)}
                    onMouseLeave={() => setTooltip(null)}
                    onFocus={(event) => showTooltip(event, label)}
                    onBlur={() => setTooltip(null)}
                    aria-label={label}
                    className={`relative flex items-center justify-center p-3 rounded-xl transition-colors cursor-pointer border ${
                      isParentActive
                        ? 'bg-white/15 border-white/30 text-white font-bold'
                        : 'bg-transparent border-transparent text-white/80 hover:bg-white/10 hover:text-white font-medium'
                    }`}
                  >
                    <Icon size={20} />
                    <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-white" />
                  </button>
                );
              }

              // Expanded view: accordion button + child links
              return (
                <div key={item.labelKey} className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => toggleGroup(item.labelKey)}
                    className={`w-full relative flex items-center justify-between rounded-xl transition-colors cursor-pointer border px-3 py-3 text-sm ${
                      isParentActive
                        ? 'bg-white/15 border-white/30 text-white font-bold'
                        : 'bg-transparent border-transparent text-white/80 hover:bg-white/10 hover:text-white font-medium'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <Icon size={20} />
                      <span className="leading-relaxed">{label}</span>
                    </div>
                    <ChevronDown
                      size={16}
                      className={`text-white/60 transition-transform duration-200 shrink-0 ${
                        isGroupOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {isGroupOpen && (
                    <div className="flex flex-col gap-1 ms-6 ps-2.5 border-s border-white/20 mt-1 mb-1">
                      {item.children.map((child) => {
                        const isChildActive =
                          child.href === '/subscriptions'
                            ? pathname === '/subscriptions'
                            : pathname === child.href || pathname.startsWith(child.href + '/');
                        const ChildIcon = child.icon;
                        const childLabel = t(child.labelKey);
                        return (
                          <Link
                            key={child.href}
                            href={child.href}
                            aria-current={isChildActive ? 'page' : undefined}
                            className={`flex items-center gap-2.5 px-3 py-2 text-xs rounded-lg transition-colors border ${
                              isChildActive
                                ? 'bg-white/10 text-white font-bold border-r-4 border-white shadow-sm'
                                : 'border-transparent text-white/70 hover:bg-white/10 hover:text-white font-medium'
                            }`}
                          >
                            <ChildIcon size={14} className="shrink-0 text-white" />
                            <span className="flex-1">{childLabel}</span>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            }

            // Normal single link
            const isActive = pathname === item.href || (item.href !== "/" && pathname.startsWith((item.href || '') + "/"));
            return (
              <Link
                key={item.href}
                href={item.href || '#'}
                aria-label={label}
                aria-current={isActive ? 'page' : undefined}
                onMouseEnter={(event) => showTooltip(event, label)}
                onMouseLeave={() => setTooltip(null)}
                onFocus={(event) => showTooltip(event, label)}
                onBlur={() => setTooltip(null)}
                onClick={() => setTooltip(null)}
                className={`relative flex items-center rounded-xl transition-colors cursor-pointer border ${
                  isActive
                    ? 'bg-white/15 border-white/30 text-white font-bold'
                    : 'bg-transparent border-transparent text-white/80 hover:bg-white/10 hover:text-white font-medium'
                } ${
                  isCollapsed ? 'justify-center p-3' : 'gap-3 px-3 py-3 text-sm'
                }`}
              >
                <div className="relative shrink-0 flex items-center justify-center">
                  <Icon size={20} />
                  {item.href === '/notifications' && pendingCount > 0 && (
                    <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-white ring-2 ring-black/40" />
                  )}
                </div>
                {!isCollapsed && <span className="flex-1 leading-relaxed">{label}</span>}
              </Link>
            );
          })}
        </nav>

        {/* User Profile Trigger Area with Drop-Up Menu */}
        <div className="mt-auto pt-4 w-full relative">
          {profileOpen && (
            <div
              className={`bg-black/80 border border-white/20 shadow-[0_8px_32px_rgba(0,0,0,0.08)] rounded-2xl absolute bottom-full mb-3 p-2 z-[100] ${
                isCollapsed
                  ? isRtl ? 'w-60 right-full mr-3' : 'w-60 left-full ml-3'
                  : 'w-full right-0 left-0'
              }`}
            >
              {/* Profile Button: Opens User Profile Modal */}
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  setIsProfileModalOpen(true);
                }}
                className={`w-full ${isRtl ? 'text-right' : 'text-left'} px-3 py-2.5 text-xs font-bold hover:bg-white/10 rounded-xl transition-colors flex items-center gap-2.5 cursor-pointer text-white`}
              >
                <span className="text-sm">👤</span>
                <span className="flex-1">{t('sidebar.userProfile')}</span>
                <span className="text-[10px] bg-white/15 text-white border border-white/25 px-2 py-0.5 rounded-full font-mono font-bold">
                  {lang.toUpperCase()}
                </span>
              </button>

              <div className="border-t border-white/20 my-1" />

              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  notifyOfflineBeforeSignOut();
                  sessionStorage.removeItem("welcome_toast_shown");
                  signOut({ callbackUrl: "/login" });
                }}
                className={`w-full ${isRtl ? 'text-right' : 'text-left'} px-3 py-2 text-xs text-rose-200 font-bold hover:bg-rose-500/15 rounded-xl transition-colors flex items-center gap-2 cursor-pointer`}
              >
                <LogOut size={15} className="shrink-0 text-rose-300" />
                <span>{t('sidebar.logout')}</span>
              </button>
            </div>
          )}

          {/* Admin-only (or 'users' permission) User Section Permissions Button */}
          {canManageUsers && (
            <button
              type="button"
              onClick={() => {
                setTooltip(null);
                openPermissionsModal();
              }}
              onMouseEnter={(event) => showTooltip(event, 'صلاحيات المستخدمين')}
              onMouseLeave={() => setTooltip(null)}
              onFocus={(event) => showTooltip(event, 'صلاحيات المستخدمين')}
              onBlur={() => setTooltip(null)}
              aria-label="صلاحيات المستخدمين"
              title="صلاحيات المستخدمين"
              className={`w-full mb-2 flex items-center rounded-xl border border-sky-400/30 bg-sky-500/15 hover:bg-sky-500/25 text-sky-100 transition-colors cursor-pointer ${
                isCollapsed ? 'justify-center p-2.5' : 'justify-center gap-2 px-3 py-2 text-xs font-bold'
              }`}
            >
              <ShieldCheck size={16} className="shrink-0 text-sky-300" />
              {!isCollapsed && <span>صلاحيات المستخدمين</span>}
            </button>
          )}

          {/* Profile Trigger Button */}
          <button
            type="button"
            onClick={() => setProfileOpen(!profileOpen)}
            aria-expanded={profileOpen}
            className={`w-full flex items-center rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 transition-colors cursor-pointer ${
              isCollapsed ? 'justify-center p-2' : 'justify-between p-2.5'
            }`}
            title={currentDisplayName}
            aria-label={currentDisplayName}
          >
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full border border-white/30 bg-white/10 flex items-center justify-center font-bold text-xs shrink-0 text-white">
                {activeSession?.user?.name
                  ? activeSession.user.name.slice(0, 2).toUpperCase()
                  : currentUser.avatar}
              </div>
              {!isCollapsed && (
                <div className={isRtl ? 'text-right' : 'text-left'}>
                  <div className="text-xs font-extrabold text-white truncate max-w-[130px]">
                    {activeSession?.user?.name || currentDisplayName}
                  </div>
                  <div className="text-[10px] font-semibold text-white/80 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-white" />
                    <span>
                      {userRoleDisplay || t('status.online')}
                    </span>
                  </div>
                </div>
              )}
            </div>
            {!isCollapsed && <span className="w-2 h-2 rounded-full bg-white" />}
          </button>
        </div>
      </aside>

      {/* Tooltip Portal */}
      {isMounted &&
        tooltip &&
        createPortal(
          <div
            role="tooltip"
            className="fixed -translate-y-1/2 p-2.5 px-4 text-xs font-bold text-white bg-black/80 border border-white/20 rounded-xl shadow-lg pointer-events-none z-[100]"
            style={{
              top: tooltip.top,
              right: tooltip.right !== undefined ? `${tooltip.right}px` : undefined,
              left: tooltip.left !== undefined ? `${tooltip.left}px` : undefined,
            }}
          >
            {tooltip.label}
          </div>,
          document.body
        )}

      {/* Interactive User Profile & Language Switcher Modal */}
      <UserProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
      />
    </>
  );
}
