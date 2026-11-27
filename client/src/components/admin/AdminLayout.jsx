import React, { useState } from 'react';
import { Outlet, Navigate, NavLink, Link, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Building2,
  MapPin,
  Users,
  BarChart3,
  ShieldCheck,
  FileText,
  Settings,
  LogOut,
  Menu,
  X,
  ArrowUpRight,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { LoadingSpinner } from '../common/LoadingSpinner.jsx';
import { Button } from '../common/Button.jsx';

export const AdminLayout = () => {
  const { user, restaurant, isAuthenticated, isAdmin, loading, logout } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-charcoal-50">
        <LoadingSpinner label="Verifying administrator session..." size="lg" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/admin/login" state={{ from: location }} replace />;
  }

  // Prevent restaurant staff from accessing admin routes even if URL is entered manually
  if (!isAdmin) {
    const fallbackRoute =
      user?.role === 'kitchen' ? '/kitchen' : user?.role === 'cashier' ? '/pos' : '/dashboard';

    return (
      <div className="min-h-screen bg-charcoal-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-xl border border-charcoal-200 shadow-sm p-8 text-center">
          <div className="w-12 h-12 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="mt-4 text-lg font-bold font-heading text-charcoal-950">
            Administrator Access Required
          </h1>
          <p className="mt-2 text-sm text-charcoal-600">
            Your account (<span className="font-medium capitalize">{user?.role}</span>) does not have permission to access the Servora Admin Portal.
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <Link to={fallbackRoute}>
              <Button size="sm">Return to Workspace</Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const navGroups = [
    {
      title: 'Overview',
      items: [
        { label: 'Dashboard', to: '/admin', icon: LayoutDashboard, end: true },
        { label: 'System Analytics', to: '/admin/analytics', icon: BarChart3 },
      ],
    },
    {
      title: 'Organization',
      items: [
        { label: 'Restaurants', to: '/admin/restaurants', icon: Building2 },
        { label: 'Branches', to: '/admin/branches', icon: MapPin },
        { label: 'Users & Staff', to: '/admin/users', icon: Users },
      ],
    },
    {
      title: 'Governance & Security',
      items: [
        { label: 'Roles & Sessions', to: '/admin/permissions', icon: ShieldCheck },
        { label: 'Audit Logs', to: '/admin/audit-logs', icon: FileText },
        { label: 'System Settings', to: '/admin/settings', icon: Settings },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-charcoal-50 flex flex-col antialiased">
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-charcoal-950/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Admin Sidebar */}
      <aside
        className={`fixed top-0 left-0 bottom-0 z-50 w-64 bg-charcoal-950 text-charcoal-100 flex flex-col border-r border-charcoal-800 transition-transform duration-200 lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 flex items-center justify-between px-5 border-b border-charcoal-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-forest-800 flex items-center justify-center border border-forest-700">
              <ShieldCheck className="w-4 h-4 text-ivory-50" />
            </div>
            <div>
              <div className="font-heading font-bold text-sm text-white tracking-tight">
                Servora Admin
              </div>
              <div className="text-[11px] text-charcoal-400 truncate max-w-[135px]">
                {user?.role === 'superadmin' ? 'Platform Console' : restaurant?.name || 'Admin Console'}
              </div>
            </div>
          </div>
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 text-charcoal-400 hover:text-white rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-5 space-y-6">
          {navGroups.map((group) => (
            <div key={group.title}>
              <div className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-charcoal-500">
                {group.title}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      onClick={() => {
                        if (window.innerWidth < 1024) setSidebarOpen(false);
                      }}
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                          isActive
                            ? 'bg-charcoal-800 text-white border border-charcoal-700'
                            : 'text-charcoal-300 hover:text-white hover:bg-charcoal-900'
                        }`
                      }
                    >
                      <Icon className="w-4 h-4 text-charcoal-400" />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-charcoal-800 space-y-2">
          {user?.restaurantId && (
            <Link
              to="/dashboard"
              className="flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-charcoal-300 hover:text-white hover:bg-charcoal-900 border border-charcoal-800 transition-colors"
            >
              <span>Operations Workspace</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-charcoal-400" />
            </Link>
          )}
          <div className="flex items-center gap-2.5 px-2 py-1.5">
            <div className="w-8 h-8 rounded-lg bg-forest-800 text-ivory-50 flex items-center justify-center text-xs font-bold">
              {user?.name ? user.name[0].toUpperCase() : 'A'}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-semibold text-white truncate">{user?.name}</div>
              <div className="text-[11px] text-charcoal-400 capitalize">{user?.role}</div>
            </div>
            <button
              onClick={logout}
              title="Sign Out"
              className="p-1.5 text-charcoal-400 hover:text-rose-400 rounded-lg transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="lg:pl-64 flex flex-col flex-1 min-h-screen">
        <header className="h-16 bg-white border-b border-charcoal-200 px-4 sm:px-8 flex items-center justify-between sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg text-charcoal-600 hover:bg-charcoal-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-semibold text-charcoal-900">
              Servora Administration
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-block text-xs text-charcoal-500">
              {user?.email}
            </span>
            <button
              onClick={logout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-charcoal-200 text-xs font-medium text-charcoal-700 hover:bg-charcoal-50 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
