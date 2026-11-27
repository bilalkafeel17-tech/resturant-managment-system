import React, { useState } from 'react';
import { useNavigate, useLocation, useSearchParams, Link } from 'react-router-dom';
import { ShieldCheck, Lock, Mail, AlertCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { Input } from '../../components/common/Input.jsx';
import { Button } from '../../components/common/Button.jsx';

export const AdminLogin = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const { adminLogin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const isExpired = searchParams.get('expired') === 'true';
  const from = location.state?.from?.pathname;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!email.trim() || !password) {
      setErrorMsg('Please enter your administrator email and password.');
      return;
    }

    setLoading(true);
    try {
      await adminLogin(email.trim(), password);
      const target = from && from.startsWith('/admin') ? from : '/admin';
      navigate(target, { replace: true });
    } catch (err) {
      setErrorMsg(err.message || 'Administrator authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-charcoal-950 flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="flex items-center justify-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-forest-800 flex items-center justify-center border border-forest-700">
            <ShieldCheck className="w-5 h-5 text-ivory-50" />
          </div>
          <span className="font-heading font-bold text-xl tracking-tight text-white">
            Servora Admin
          </span>
        </div>

        <h1 className="mt-6 text-center text-2xl font-bold font-heading text-white tracking-tight">
          Administrator Console
        </h1>
        <p className="mt-1.5 text-center text-sm text-charcoal-400">
          Restricted access for authorized platform and restaurant administrators
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white py-8 px-6 sm:px-8 rounded-xl border border-charcoal-200 shadow-lg">
          {isExpired && !errorMsg && (
            <div className="mb-5 flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>Your administrator session expired. Please authenticate again.</span>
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
              label="Administrator Email"
              name="email"
              type="email"
              autoComplete="username"
              placeholder="admin@organization.com"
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
                placeholder="Enter administrator password"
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
              Sign In to Admin Portal
            </Button>
          </form>

          <div className="mt-6 pt-5 border-t border-charcoal-100 flex items-center justify-between text-xs text-charcoal-600">
            <span>Restaurant staff member?</span>
            <Link
              to="/login"
              className="font-semibold text-forest-800 hover:text-forest-950 hover:underline"
            >
              Go to Staff Login
            </Link>
          </div>
        </div>

        <p className="mt-6 text-center text-xs text-charcoal-500">
          All administrator sign-ins and actions are recorded in the security audit log.
        </p>
      </div>
    </div>
  );
};
