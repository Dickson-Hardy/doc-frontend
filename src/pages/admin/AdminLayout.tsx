import { useState, useEffect } from 'react';
import { Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import { 
  LayoutDashboard, 
  Users, 
  Mail, 
  QrCode, 
  Menu, 
  X,
  LogOut,
  Settings as SettingsIcon,
  ClipboardList,
  Heart,
  ShieldCheck,
  Send,
  KeyRound,
  Award
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { authApi } from '@/services/admin';

const AdminLayout = () => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const adminUser = JSON.parse(localStorage.getItem('adminUser') || '{}');

  useEffect(() => {
    const token = localStorage.getItem('adminToken');
    if (!token) {
      navigate('/admin/login');
      return;
    }
    if (adminUser.role === 'scanner' && location.pathname !== '/admin/scanner') {
      navigate('/admin/scanner', { replace: true });
    }
  }, [adminUser.role, location.pathname, navigate]);

  const allNavigation = [
    { name: 'Dashboard', href: '/admin', icon: LayoutDashboard },
    { name: 'Registrations', href: '/admin/registrations', icon: Users },
    { name: 'Spouse Registrations', href: '/admin/spouse-registrations', icon: Heart },
    { name: 'Registration Tracking', href: '/admin/registration-tracking', icon: ClipboardList },
    { name: 'Email Logs', href: '/admin/email-logs', icon: Mail },
    { name: 'Send Emails', href: '/admin/email-utility', icon: Send },
    { name: 'Scanner', href: '/admin/scanner', icon: QrCode },
    { name: 'Scanner Access', href: '/admin/scanner-access', icon: KeyRound },
    { name: 'Payment Audit', href: '/admin/payment-audit', icon: ShieldCheck },
    { name: 'CME Certificates', href: '/admin/certificates', icon: Award },
    { name: 'Settings', href: '/admin/settings', icon: SettingsIcon },
  ];
  const navigation = adminUser.role === 'scanner'
    ? allNavigation.filter((item) => item.name === 'Scanner')
    : allNavigation;

  const isActive = (path: string) => {
    if (path === '/admin') {
      return location.pathname === path;
    }
    return location.pathname === path || location.pathname.startsWith(`${path}/`);
  };

  const handleLogout = async () => {
    await authApi.logout();
    localStorage.removeItem('adminToken');
    localStorage.removeItem('adminUser');
    navigate('/admin/login');
  };

  return (
    <div className="min-h-screen bg-slate-100/80">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-20 bg-slate-900/40 backdrop-blur-[1px] lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <div
        className={`fixed inset-y-0 left-0 z-30 w-64 border-r border-slate-200 bg-white shadow-sm transform transition-transform duration-300 ease-in-out lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex flex-col h-full">
          <div className="flex items-center justify-between h-16 px-6 border-b border-slate-200">
            <h1 className="text-xl font-bold text-slate-900">CMDA Admin</h1>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="rounded-md p-1 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Close admin navigation"
            >
              <X className="w-6 h-6" />
            </button>
          </div>

          <div className="border-b border-slate-200 bg-slate-50 px-6 py-4">
            <p className="text-sm font-medium text-slate-900">
              {adminUser.firstName} {adminUser.lastName}
            </p>
            <p className="text-xs text-slate-600">{adminUser.email}</p>
            <p className="mt-1 text-xs capitalize text-slate-500">{adminUser.role}</p>
          </div>

          <nav className="flex-1 px-4 py-6 space-y-1 overflow-y-auto">
            {navigation.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href);
              return (
                <Link
                  key={item.name}
                  to={item.href}
                  onClick={() => setSidebarOpen(false)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-5 h-5 mr-3 ${active ? 'text-white' : 'text-slate-400'}`} />
                  {item.name}
                </Link>
              );
            })}
          </nav>

          <div className="p-4 border-t border-slate-200">
            <Button
              variant="ghost"
              onClick={handleLogout}
              className="w-full justify-start text-slate-600 hover:text-red-600 hover:bg-red-50"
            >
              <LogOut className="w-5 h-5 mr-3" />
              Logout
            </Button>
          </div>
        </div>
      </div>

      <div className="lg:pl-64">
        <div className="sticky top-0 z-10 flex h-14 items-center border-b border-slate-200 bg-white/95 px-4 backdrop-blur lg:px-8">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="rounded-md p-1 text-slate-700 hover:bg-slate-100 lg:hidden"
            aria-label="Open admin navigation"
            aria-expanded={sidebarOpen}
          >
            <Menu className="w-6 h-6" />
          </button>
          <div className="flex-1 lg:ml-0 ml-4">
            <p className="text-sm font-medium text-slate-500">Conference Management</p>
          </div>
        </div>

        <main className="p-4 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
};

export default AdminLayout;
