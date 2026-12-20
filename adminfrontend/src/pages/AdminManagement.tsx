import React, { useState, useEffect } from 'react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Plus, Shield, User } from 'lucide-react';
import toast from 'react-hot-toast';
import { authFetch } from '../services/api';

interface Admin {
  id: string;
  username: string;
  name: string;
  email: string;
  priority: number;
  isActive: boolean;
  lastLogin: string;
  createdAt: string;
}

const AdminManagement: React.FC = () => {
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [creating, setCreating] = useState(false);
  const [currentAdmin, setCurrentAdmin] = useState<any>(null);

  const [formData, setFormData] = useState({
    username: '',
    password: '',
    priority: 2
  });
  const [pwForm, setPwForm] = useState({ current: '', next: '', confirm: '' });
  const [pwSubmitting, setPwSubmitting] = useState(false);

  interface CompressRow { name: string; outcome: string; reason?: string; before: number; after?: number }
  interface CompressReport {
    mode: string; scanned: number; converted: number; skipped: number; failed: number;
    totalBeforeBytes: number; totalAfterBytes: number; savingsPercent: number;
    results: CompressRow[];
  }
  const [compressing, setCompressing] = useState(false);
  const [compressReport, setCompressReport] = useState<CompressReport | null>(null);

  const runCompression = async (apply: boolean) => {
    setCompressing(true);
    try {
      const res = await authFetch('/admin/media/compress-library', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apply })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.message || 'Compression run failed');
        return;
      }
      setCompressReport(data.data);
      if (apply) {
        toast.success(`Compressed ${data.data.converted} images — library ${data.data.savingsPercent}% smaller`);
      } else {
        toast.success(`Dry run: ${data.data.converted} images would compress`);
      }
    } catch {
      toast.error('Compression run failed');
    } finally {
      setCompressing(false);
    }
  };

  const formatBytes = (n: number) => {
    if (!Number.isFinite(n) || n < 0) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
    return `${(n / 1024 / 1024).toFixed(1)} MiB`;
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwForm.next !== pwForm.confirm) {
      toast.error('New passwords do not match');
      return;
    }
    if (pwForm.next.length < 12) {
      toast.error('New password must be at least 12 characters');
      return;
    }
    setPwSubmitting(true);
    try {
      const res = await authFetch('/admin-auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: pwForm.current, newPassword: pwForm.next })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.message || 'Password change failed');
        return;
      }
      // the rotation invalidates every other session; ours is reissued
      if (data.token) localStorage.setItem('adminToken', data.token);
      toast.success('Password updated — all other sessions signed out');
      setPwForm({ current: '', next: '', confirm: '' });
    } catch {
      toast.error('Password change failed');
    } finally {
      setPwSubmitting(false);
    }
  };

  useEffect(() => {
    // Get current admin info
    const adminInfo = localStorage.getItem('adminInfo');
    if (adminInfo) {
      setCurrentAdmin(JSON.parse(adminInfo));
    }
    fetchAdmins();
  }, []);

  const fetchAdmins = async () => {
    try {
      const response = await authFetch('/admin-auth/list');

      const data = await response.json();
      if (data.success) {
        setAdmins(data.admins);
      } else {
        toast.error(data.message || 'Failed to fetch admins');
      }
    } catch (error) {
      console.error('Fetch admins error:', error);
      toast.error('Failed to load admins');
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.username || !formData.password) {
      toast.error('Username and password are required');
      return;
    }

    setCreating(true);
    try {
      const response = await authFetch('/admin-auth/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(formData)
      });

      const data = await response.json();
      if (data.success) {
        toast.success('Admin created successfully!');
        setShowCreateForm(false);
        setFormData({ username: '', password: '', priority: 2 });
        fetchAdmins();
      } else {
        toast.error(data.message || 'Failed to create admin');
      }
    } catch (error) {
      console.error('Create admin error:', error);
      toast.error('Failed to create admin');
    } finally {
      setCreating(false);
    }
  };

  // Check if current user is super admin
  if (!currentAdmin || currentAdmin.priority !== 1) {
    return (
      <div className="min-h-screen bg-background p-6 flex items-center justify-center">
        <div className="text-center">
          <Shield className="w-16 h-16 text-muted-foreground mx-auto mb-4" />
          <h2 className="text-2xl font-bold text-foreground mb-2">Access Denied</h2>
          <p className="text-muted-foreground">
            Only super admins (Priority 1) can access this page.
          </p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-background p-6 flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background p-6">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="flex justify-between items-center mb-8">
          <div>
            <h1 className="text-3xl font-bold text-foreground mb-2">Admin Management</h1>
            <p className="text-muted-foreground">Manage admin accounts and permissions</p>
          </div>
          <Button onClick={() => setShowCreateForm(!showCreateForm)}>
            <Plus className="w-4 h-4 mr-2" />
            Create New Admin
          </Button>
        </div>

        {/* Credential rotation — the incident-response path for a leaked
            password. Built 2026-12-20: no rotation surface existed at all. */}
        <div className="bg-card border border-border rounded-lg p-6 mb-6">
          <h2 className="text-lg font-semibold text-foreground mb-1">Change Your Password</h2>
          <p className="text-sm text-muted-foreground mb-4">
            Rotating signs out every other session immediately, including any an attacker holds.
          </p>
          <form onSubmit={handleChangePassword} className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div>
              <Label htmlFor="pw-current">Current password</Label>
              <Input
                id="pw-current"
                type="password"
                autoComplete="current-password"
                value={pwForm.current}
                onChange={(e) => setPwForm({ ...pwForm, current: e.target.value })}
                required
              />
            </div>
            <div>
              <Label htmlFor="pw-next">New password (12+ characters)</Label>
              <Input
                id="pw-next"
                type="password"
                autoComplete="new-password"
                value={pwForm.next}
                onChange={(e) => setPwForm({ ...pwForm, next: e.target.value })}
                required
              />
            </div>
            <div>
              <Label htmlFor="pw-confirm">Confirm new password</Label>
              <Input
                id="pw-confirm"
                type="password"
                autoComplete="new-password"
                value={pwForm.confirm}
                onChange={(e) => setPwForm({ ...pwForm, confirm: e.target.value })}
                required
              />
            </div>
            <div>
              <Button type="submit" disabled={pwSubmitting}>
                {pwSubmitting ? 'Rotating…' : 'Rotate Password'}
              </Button>
            </div>
          </form>
        </div>

        {/* Image library compression — the runbook shell step as an audited
            UI action. Dry-run first; apply is explicit because it rewrites
            every oversized image in the library. */}
        <div className="bg-card border border-border rounded-lg p-6 mb-6">
          <h2 className="text-lg font-semibold text-foreground mb-1">Image Library Compression</h2>
          <p className="text-sm text-muted-foreground mb-4">
            Recompresses the MongoDB image library (webp, max 1600px). Run the dry run first — apply rewrites the library in place.
          </p>
          <div className="flex gap-2 mb-4">
            <Button type="button" variant="outline" disabled={compressing} onClick={() => runCompression(false)}>
              {compressing ? 'Running…' : 'Dry Run'}
            </Button>
            <Button
              type="button"
              disabled={compressing || !compressReport || compressReport.mode !== 'dry-run' || compressReport.converted === 0}
              onClick={() => runCompression(true)}
            >
              Apply Compression
            </Button>
          </div>
          {compressReport && (
            <div className="text-sm">
              <p className="text-foreground mb-2">
                {compressReport.mode === 'dry-run' ? 'Dry run' : 'Applied'}: {compressReport.converted} {compressReport.mode === 'dry-run' ? 'would convert' : 'converted'},
                {' '}{compressReport.skipped} already optimal, {compressReport.failed} failed —
                library {formatBytes(compressReport.totalBeforeBytes)} → {formatBytes(compressReport.totalAfterBytes)}
                {' '}({compressReport.savingsPercent}% smaller)
              </p>
              {compressReport.converted > 0 && (
                <div className="max-h-48 overflow-y-auto border border-border rounded">
                  <table className="w-full">
                    <tbody className="divide-y divide-border">
                      {compressReport.results
                        .filter((r) => r.outcome === 'converted' || r.outcome === 'would-convert' || r.outcome === 'failed')
                        .map((r) => (
                          <tr key={r.name}>
                            <td className="px-3 py-1.5 text-foreground font-mono text-xs">{r.name}</td>
                            <td className="px-3 py-1.5 text-muted-foreground text-xs">
                              {r.outcome === 'failed'
                                ? `failed — ${r.reason}`
                                : `${formatBytes(r.before)} → ${r.after != null ? formatBytes(r.after) : '—'}`}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Create Form */}
        {showCreateForm && (
          <div className="bg-card border border-border rounded-lg p-6 mb-6">
            <h2 className="text-lg font-semibold text-foreground mb-4">Create New Admin</h2>
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="username">Username *</Label>
                  <Input
                    id="username"
                    value={formData.username}
                    onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                    placeholder="Enter username"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="password">Password *</Label>
                  <Input
                    id="password"
                    type="password"
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    placeholder="Enter password (min 6 characters)"
                    required
                    minLength={6}
                  />
                </div>
              </div>
              <div className="flex justify-end space-x-2">
                <Button type="button" variant="outline" onClick={() => setShowCreateForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={creating}>
                  {creating ? 'Creating...' : 'Create Admin'}
                </Button>
              </div>
            </form>
          </div>
        )}

        {/* Admins List */}
        <div className="bg-card border border-border rounded-lg overflow-hidden">
          <table className="w-full">
            <thead className="bg-muted">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Username</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Priority</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Last Login</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {admins.map((admin) => (
                <tr key={admin.id}>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center">
                      <User className="w-4 h-4 mr-2 text-muted-foreground" />
                      <span className="text-sm font-medium text-foreground">{admin.username}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                      admin.priority === 1 
                        ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200'
                        : 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200'
                    }`}>
                      {admin.priority === 1 ? (
                        <>
                          <Shield className="w-3 h-3 mr-1" />
                          Super Admin
                        </>
                      ) : (
                        `Priority ${admin.priority}`
                      )}
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-muted-foreground">
                    {admin.lastLogin ? new Date(admin.lastLogin).toLocaleDateString() : 'Never'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {admins.length === 0 && (
          <div className="text-center py-12">
            <User className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground">No admins found</p>
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminManagement;
