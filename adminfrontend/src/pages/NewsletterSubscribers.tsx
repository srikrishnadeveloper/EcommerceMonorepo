import React, { useState, useEffect, useCallback } from 'react';
import { Button } from '../components/ui/button';
import toast from 'react-hot-toast';
import { authFetch } from '../services/api';
import { Trash2, RefreshCw, Download, Mail } from 'lucide-react';

interface SubscriberRow {
  _id: string;
  email: string;
  source: string;
  subscribedAt: string;
  status: 'active' | 'unsubscribed';
  unsubscribedAt: string | null;
}

const formatWhen = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};

const NewsletterSubscribers: React.FC = () => {
  const [rows, setRows] = useState<SubscriberRow[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const load = useCallback(async (term: string) => {
    try {
      setIsLoading(true);
      const params = term ? `?search=${encodeURIComponent(term)}` : '';
      const response = await authFetch(`/admin/newsletter/subscribers${params}`);
      const data = await response.json();
      if (data.success) {
        setRows(data.data || []);
        setTotal(data.total || 0);
      } else {
        toast.error(data.message || 'Failed to load subscribers');
      }
    } catch {
      toast.error('Failed to load subscribers');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => load(search), 300);
    return () => clearTimeout(t);
  }, [search, load]);

  const handleDelete = async (row: SubscriberRow) => {
    if (!window.confirm(`Remove ${row.email} from the subscriber list? This honors a manual removal request and cannot be undone.`)) return;
    try {
      setBusyId(row._id);
      const response = await authFetch(`/admin/newsletter/subscribers/${row._id}`, { method: 'DELETE' });
      const data = await response.json();
      if (data.success) {
        toast.success(data.message || 'Subscriber removed');
        await load(search);
      } else {
        toast.error(data.message || 'Failed to remove subscriber');
      }
    } catch {
      toast.error('Failed to remove subscriber');
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = async () => {
    try {
      const response = await authFetch('/admin/newsletter/subscribers/export');
      if (!response.ok) {
        toast.error('Export failed');
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `newsletter-subscribers-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Export failed');
    }
  };

  const activeCount = rows.filter((r) => r.status === 'active').length;

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Mail className="h-6 w-6" /> Newsletter Subscribers
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {total} total{rows.length !== total ? ` (${rows.length} shown)` : ''} — {activeCount} active in this view. Unsubscribed entries are never mailed; deletion honors manual removal requests.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => load(search)} disabled={isLoading}>
            <RefreshCw className={`h-4 w-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
          <Button variant="outline" onClick={handleExport}>
            <Download className="h-4 w-4 mr-2" /> Export CSV
          </Button>
        </div>
      </div>

      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search by email…"
        className="mb-4 w-full max-w-md px-3 py-2 border border-border rounded-md bg-background text-foreground"
      />

      <div className="border border-border rounded-md overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted">
            <tr>
              <th className="text-left px-4 py-2 font-medium">Email</th>
              <th className="text-left px-4 py-2 font-medium">Source</th>
              <th className="text-left px-4 py-2 font-medium">Subscribed</th>
              <th className="text-left px-4 py-2 font-medium">Status</th>
              <th className="text-right px-4 py-2 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && !isLoading && (
              <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">No subscribers found</td></tr>
            )}
            {rows.map((row) => (
              <tr key={row._id} className="border-t border-border">
                <td className="px-4 py-2">{row.email}</td>
                <td className="px-4 py-2 text-muted-foreground">{row.source}</td>
                <td className="px-4 py-2 text-muted-foreground">{formatWhen(row.subscribedAt)}</td>
                <td className="px-4 py-2">
                  {row.status === 'active' ? (
                    <span className="text-green-700 dark:text-green-400">active</span>
                  ) : (
                    <span className="text-muted-foreground" title={row.unsubscribedAt ? `Unsubscribed ${formatWhen(row.unsubscribedAt)}` : undefined}>
                      unsubscribed — never mailed
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleDelete(row)}
                    disabled={busyId === row._id}
                    aria-label={`Remove ${row.email}`}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default NewsletterSubscribers;
