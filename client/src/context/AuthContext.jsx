import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api } from '../services/api.js';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [restaurant, setRestaurant] = useState(null);
  const [branches, setBranches] = useState([]);
  const [activeBranch, setActiveBranch] = useState(null);
  const [loading, setLoading] = useState(true);

  const hydrateSession = useCallback((res) => {
    setUser(res.user);
    setRestaurant(res.restaurant || null);
    setBranches(res.branches || []);

    const savedBranchId = localStorage.getItem('servora_active_branch_id');
    let selectedBranch = null;

    if (savedBranchId && res.branches?.some((b) => b._id === savedBranchId)) {
      selectedBranch = res.branches.find((b) => b._id === savedBranchId);
    } else if (res.user?.branchId && res.branches?.some((b) => b._id === res.user.branchId)) {
      selectedBranch = res.branches.find((b) => b._id === res.user.branchId);
    } else if (res.branches && res.branches.length > 0) {
      selectedBranch = res.branches[0];
    }

    if (selectedBranch) {
      setActiveBranch(selectedBranch);
      localStorage.setItem('servora_active_branch_id', selectedBranch._id);
    } else {
      setActiveBranch(null);
    }
  }, []);

  // Initialize and restore authenticated session from HTTP-only cookie
  const refreshAuth = useCallback(async () => {
    try {
      const res = await api.get('/auth/me');
      if (res.success && res.user) {
        hydrateSession(res);
      } else {
        setUser(null);
      }
    } catch {
      setUser(null);
      setRestaurant(null);
      setBranches([]);
      setActiveBranch(null);
    } finally {
      setLoading(false);
    }
  }, [hydrateSession]);

  useEffect(() => {
    refreshAuth();
  }, [refreshAuth]);

  // Staff Portal Login (rejects admin/superadmin on server)
  const login = async (email, password) => {
    const res = await api.post('/auth/login', { email, password });
    if (res.success) {
      hydrateSession(res);
      return res;
    }
    throw new Error(res.message || 'Login failed');
  };

  // Dedicated Admin Portal Login (rejects staff on server)
  const adminLogin = async (email, password) => {
    const res = await api.post('/auth/admin/login', { email, password });
    if (res.success) {
      hydrateSession(res);
      return res;
    }
    throw new Error(res.message || 'Admin login failed');
  };

  const registerRestaurant = async (payload) => {
    const res = await api.post('/auth/register-restaurant', payload);
    if (res.success) {
      setUser(res.user);
      setRestaurant(res.restaurant);
      setBranches([res.branch]);
      setActiveBranch(res.branch);
      localStorage.setItem('servora_active_branch_id', res.branch._id);
      return res;
    }
    throw new Error(res.message || 'Registration failed');
  };

  const switchBranch = (branchId) => {
    const target = branches.find((b) => b._id === branchId);
    if (target) {
      setActiveBranch(target);
      localStorage.setItem('servora_active_branch_id', target._id);
      window.dispatchEvent(new Event('branch-changed'));
    }
  };

  const logout = async () => {
    const wasAdminPortal = window.location.pathname.startsWith('/admin');
    try {
      await api.post('/auth/logout');
    } catch {
      // Proceed with local state cleanup even if network call fails
    }
    localStorage.removeItem('servora_active_branch_id');
    setUser(null);
    setRestaurant(null);
    setBranches([]);
    setActiveBranch(null);
    window.location.href = wasAdminPortal ? '/admin/login' : '/login';
  };

  const updateProfile = async (data) => {
    const res = await api.put('/auth/profile', data);
    if (res.success) {
      setUser(res.user);
    }
    return res;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        restaurant,
        branches,
        activeBranch,
        loading,
        login,
        adminLogin,
        registerRestaurant,
        logout,
        switchBranch,
        updateProfile,
        refreshAuth,
        isAuthenticated: !!user,
        isSuperadmin: user?.role === 'superadmin',
        isAdmin: user?.role === 'admin' || user?.role === 'superadmin',
        isManager: user?.role === 'manager' || user?.role === 'admin' || user?.role === 'superadmin',
        isCashier: user?.role === 'cashier',
        isKitchen: user?.role === 'kitchen',
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
};
