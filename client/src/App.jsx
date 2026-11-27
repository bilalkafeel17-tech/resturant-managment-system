import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import { SocketProvider } from './context/SocketContext.jsx';
import { AppLayout } from './components/layout/AppLayout.jsx';
import { AdminLayout } from './components/admin/AdminLayout.jsx';

// Auth Pages
import { Login } from './pages/auth/Login.jsx';
import { AdminLogin } from './pages/auth/AdminLogin.jsx';
import { ForgotPassword } from './pages/auth/ForgotPassword.jsx';
import { ResetPassword } from './pages/auth/ResetPassword.jsx';
import { RegisterRestaurant } from './pages/auth/RegisterRestaurant.jsx';

// Admin Portal Pages
import { AdminDashboard } from './pages/admin/AdminDashboard.jsx';
import { AdminRestaurants } from './pages/admin/AdminRestaurants.jsx';
import { AdminBranches } from './pages/admin/AdminBranches.jsx';
import { AdminUsers } from './pages/admin/AdminUsers.jsx';
import { AdminAnalytics } from './pages/admin/AdminAnalytics.jsx';
import { AdminPermissions } from './pages/admin/AdminPermissions.jsx';
import { AdminAuditLogs } from './pages/admin/AdminAuditLogs.jsx';

// Operational SaaS Pages
import { Dashboard } from './pages/dashboard/Dashboard.jsx';
import { POS } from './pages/pos/POS.jsx';
import { KitchenDisplay } from './pages/kds/KitchenDisplay.jsx';
import { Orders } from './pages/orders/Orders.jsx';
import { TableManagement } from './pages/tables/TableManagement.jsx';
import { Reservations } from './pages/reservations/Reservations.jsx';
import { MenuManagement } from './pages/menu/MenuManagement.jsx';
import { Inventory } from './pages/inventory/Inventory.jsx';
import { Recipes } from './pages/inventory/Recipes.jsx';
import { Purchases } from './pages/inventory/Purchases.jsx';
import { Suppliers } from './pages/inventory/Suppliers.jsx';
import { Expenses } from './pages/expenses/Expenses.jsx';
import { Reports } from './pages/reports/Reports.jsx';
import { StaffManagement } from './pages/staff/StaffManagement.jsx';
import { RestaurantSettings } from './pages/settings/RestaurantSettings.jsx';
import { NotFound } from './pages/NotFound.jsx';

// Role-aware root redirector
const RootRedirect = () => {
  const { user, isAuthenticated } = useAuth();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (user?.role === 'superadmin') return <Navigate to="/admin" replace />;
  if (user?.role === 'kitchen') return <Navigate to="/kitchen" replace />;
  if (user?.role === 'cashier') return <Navigate to="/pos" replace />;
  return <Navigate to="/dashboard" replace />;
};

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <SocketProvider>
          <Routes>
            {/* Public Auth Routes */}
            <Route path="/login" element={<Login />} />
            <Route path="/admin/login" element={<AdminLogin />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/register-restaurant" element={<RegisterRestaurant />} />

            {/* Dedicated Protected Admin Portal Routes */}
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<AdminDashboard />} />
              <Route path="restaurants" element={<AdminRestaurants />} />
              <Route path="branches" element={<AdminBranches />} />
              <Route path="users" element={<AdminUsers />} />
              <Route path="analytics" element={<AdminAnalytics />} />
              <Route path="permissions" element={<AdminPermissions />} />
              <Route path="audit-logs" element={<AdminAuditLogs />} />
              <Route path="settings" element={<RestaurantSettings />} />
            </Route>

            {/* Protected Operational SaaS App Routes */}
            <Route path="/" element={<AppLayout />}>
              <Route index element={<RootRedirect />} />
              <Route path="dashboard" element={<Dashboard />} />
              <Route path="pos" element={<POS />} />
              <Route path="kitchen" element={<KitchenDisplay />} />
              <Route path="orders" element={<Orders />} />
              <Route path="tables" element={<TableManagement />} />
              <Route path="reservations" element={<Reservations />} />
              <Route path="menu" element={<MenuManagement />} />
              <Route path="inventory" element={<Inventory />} />
              <Route path="recipes" element={<Recipes />} />
              <Route path="purchases" element={<Purchases />} />
              <Route path="suppliers" element={<Suppliers />} />
              <Route path="expenses" element={<Expenses />} />
              <Route path="reports" element={<Reports />} />
              <Route path="staff" element={<StaffManagement />} />
              <Route path="settings" element={<RestaurantSettings />} />
            </Route>

            {/* 404 Catch-all */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </SocketProvider>
      </AuthProvider>
    </ToastProvider>
  );
}
