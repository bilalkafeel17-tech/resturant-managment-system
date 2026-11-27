import React, { useState } from 'react';
import { useNavigate, useLocation, useSearchParams, Link } from 'react-router-dom';
import { Lock, Mail, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { Input } from '../../components/common/Input.jsx';
import { Button } from '../../components/common/Button.jsx';

export const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const isExpired = searchParams.get('expired') === 'true';
  const isReset = searchParams.get('reset') === 'true';
  const from = location.state?.from?.pathname;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!email.trim() || !password) {
      setErrorMsg('Please enter both your email address and password.');
      return;
    }

    setLoading(true);
    try {
      const res = await login(email.trim(), password);
      if (res.user.role === 'kitchen') {
        navigate('/kitchen', { replace: true });
      } else if (res.user.role === 'cashier') {
        navigate('/pos', { replace: true });
      } else if (from && !from.startsWith('/admin')) {
        navigate(from, { replace: true });
      } else {
        navigate('/dashboard', { replace: true });
      }
    } catch (err) {
      setErrorMsg(err.message || 'Invalid email or password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-charcoal-50 flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="flex items-center justify-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-forest-900 flex items-center justify-center border border-forest-800">
            <span className="font-heading font-bold text-lg text-ivory-50">S</span>
          </div>
          <span className="font-heading font-bold text-xl tracking-tight text-charcoal-950">
            Servora
          </span>
        </div>

        <h1 className="mt-6 text-center text-2xl font-bold font-heading text-charcoal-950 tracking-tight">
          Sign in to your workspace
        </h1>
        <p className="mt-1.5 text-center text-sm text-charcoal-600">
          Restaurant staff portal for POS, Kitchen Display, and Floor Operations
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white py-8 px-6 sm:px-8 rounded-xl border border-charcoal-200 shadow-sm">
          {isExpired && !errorMsg && (
            <div className="mb-5 flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>Your session has expired. Please sign in again to continue.</span>
            </div>
          )}

          {isReset && !errorMsg && (
            <div className="mb-5 flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>Your password has been updated. Sign in with your new credentials.</span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form className="space-y-5" onSubmit={handleSubmit} autoComplete="on" noValidate>
            <Input
              label="Work Email"
              name="email"
              type="email"
              autoComplete="username"
              placeholder="name@restaurant.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              icon={Mail}
              required
            />

            <div>
              <Input
                label="Password"
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                icon={Lock}
                required
              />
              <div className="mt-1.5 flex justify-end">
                <Link
                  to="/forgot-password"
                  className="text-xs font-medium text-forest-800 hover:text-forest-950 hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
            </div>

            <Button
              type="submit"
              loading={loading}
              className="w-full rounded-lg"
              size="md"
            >
              Sign In
            </Button>
          </form>

          <div className="mt-6 pt-5 border-t border-charcoal-100 flex items-center justify-between text-xs text-charcoal-600">
            <span>New to Servora?</span>
            <Link
              to="/register-restaurant"
              className="font-semibold text-forest-800 hover:text-forest-950 hover:underline"
            >
              Register a restaurant
            </Link>
          </div>
        </div>

        <p className="mt-6 text-center text-xs text-charcoal-500">
          Protected by Servora Tenant Security &amp; Session Isolation
        </p>
      </div>
    </div>
  );
};
