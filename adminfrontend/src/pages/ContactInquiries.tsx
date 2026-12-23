import React, { useState, useEffect, useCallback } from 'react';
import { Button } from '../components/ui/button';
import toast from 'react-hot-toast';
import { authFetch } from '../services/api';
import { Trash2, RefreshCw, MailOpen, ChevronDown, ChevronUp } from 'lucide-react';

interface InquiryRow {
  _id: string;
  name: string;
  email: string;
  phone?: string;
  subject?: string;
  message: string;
  status: 'new' | 'read' | 'replied' | 'archived';
  createdAt: string;
}

const formatWhen = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};

const STATUS_STYLES: Record<string, string> = {
  new: 'bg-blue-100 text-blue-800',
  read: 'bg-gray-100 text-gray-700',
  replied: 'bg-green-100 text-green-800',
  archived: 'bg-yellow-100 text-yellow-800',
};

const ContactInquiries: React.FC = () => {
  const [rows, setRows] = useState<InquiryRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [statusFilter, setStatusFilter] = useState('all');
  const [isLoading, setIsLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const load = useCallback(async (status: string) => {
    try {
      setIsLoading(true);
      const params = status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
      const response = await authFetch(`/contact${params}`);
      const data = await response.json();
      if (data.success) {
        setRows(data.data || []);
        setCounts(data.counts || {});
      } else {
        toast.error(data.message || 'Failed to load inquiries');
      }
    } catch {
      toast.error('Failed to load inquiries');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load(statusFilter);
  }, [statusFilter, load]);

  const handleMarkRead = async (row: InquiryRow) => {
    try {
      setBusyId(row._id);
      const response = await authFetch(`/contact/${row._id}/read`, { method: 'PATCH' });
      const data = await response.json();
      if (data.success) {
        await load(statusFilter);
      } else {
        toast.error(data.message || 'Failed to update');
      }
    } catch {
      toast.error('Failed to update');
    } finally {
      setBusyId(null);
    }
  };

  const handleSetStatus = async (row: InquiryRow, status: string) => {
    try {
      setBusyId(row._id);
      const response = await authFetch(`/contact/${row._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await response.json();
      if (data.success) {
        toast.success(`Marked ${status}`);
        await load(statusFilter);
      } else {
        toast.error(data.message || 'Failed to update');
      }
    } catch {
      toast.error('Failed to update');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (row: InquiryRow) => {
    if (!window.confirm(`Delete the inquiry from ${row.email}? This cannot be undone.`)) return;
    try {
      setBusyId(row._id);
      const response = await authFetch(`/contact/${row._id}`, { method: 'DELETE' });
      const data = await response.json();
      if (data.success) {
        toast.success('Inquiry deleted');
        await load(statusFilter);
      } else {
        toast.error(data.message || 'Failed to delete');
      }
    } catch {
      toast.error('Failed to delete');
    } finally {
      setBusyId(null);
    }
  };

  const toggleExpand = (row: InquiryRow) => {
    const opening = expandedId !== row._id;
    setExpandedId(opening ? row._id : null);
    // Opening a new inquiry marks it read — the operator has seen it now.
    if (opening && row.status === 'new') {
      handleMarkRead(row);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-semibold text-foreground">Contact Inquiries</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Messages customers send through the storefront contact form.
            {counts.new ? <span className="text-blue-700 font-medium"> {counts.new} new.</span> : ' No unread messages.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="border rounded-md px-3 py-2 text-sm bg-background"
          >
            <option value="all">All ({counts.total || 0})</option>
            <option value="new">New ({counts.new || 0})</option>
            <option value="read">Read ({counts.read || 0})</option>
            <option value="replied">Replied ({counts.replied || 0})</option>
            <option value="archived">Archived ({counts.archived || 0})</option>
          </select>
          <Button type="button" variant="outline" size="sm" onClick={() => load(statusFilter)} disabled={isLoading}>
            <RefreshCw className={`h-4 w-4 mr-1 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {rows.length === 0 && !isLoading ? (
        <div className="border rounded-xl p-10 text-center text-muted-foreground">
          No inquiries{statusFilter !== 'all' ? ` with status "${statusFilter}"` : ''} yet. Messages customers send through the contact form appear here.
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={row._id} className="border rounded-xl bg-card overflow-hidden">
              <button
                type="button"
                onClick={() => toggleExpand(row)}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/50"
                aria-expanded={expandedId === row._id}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_STYLES[row.status] || STATUS_STYLES.read}`}>
                    {row.status}
                  </span>
                  <span className="font-medium text-sm truncate">{row.name || 'Unknown'}</span>
                  <span className="text-sm text-muted-foreground truncate hidden sm:inline">{row.email}</span>
                  {row.subject && <span className="text-sm truncate hidden md:inline">— {row.subject}</span>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs text-muted-foreground">{formatWhen(row.createdAt)}</span>
                  {expandedId === row._id ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </div>
              </button>
              {expandedId === row._id && (
                <div className="px-4 pb-4 border-t pt-3 space-y-3">
                  <p className="text-sm whitespace-pre-wrap">{row.message}</p>
                  {row.phone && (
                    <p className="text-sm text-muted-foreground">Phone: <a className="text-blue-700 hover:underline" href={`tel:${row.phone}`}>{row.phone}</a></p>
                  )}
                  <div className="flex items-center gap-2 flex-wrap">
                    <a
                      href={`mailto:${row.email}?subject=Re: ${encodeURIComponent(row.subject || 'Your inquiry')}`}
                      className="text-sm text-blue-700 hover:underline"
                    >
                      Reply by email
                    </a>
                    {row.status !== 'replied' && (
                      <>
                        <span className="text-muted-foreground">·</span>
                        <button
                          type="button"
                          className="text-sm text-muted-foreground hover:text-foreground"
                          disabled={busyId === row._id}
                          onClick={() => handleSetStatus(row, 'replied')}
                        >
                          Mark replied
                        </button>
                      </>
                    )}
                    <span className="text-muted-foreground">·</span>
                    <button
                      type="button"
                      className="text-sm text-muted-foreground hover:text-foreground"
                      disabled={busyId === row._id}
                      onClick={() => handleSetStatus(row, 'archived')}
                    >
                      <MailOpen className="h-3.5 w-3.5 inline mr-1" />
                      Archive
                    </button>
                    <span className="text-muted-foreground">·</span>
                    <button
                      type="button"
                      className="text-sm text-red-600 hover:text-red-800"
                      disabled={busyId === row._id}
                      onClick={() => handleDelete(row)}
                    >
                      <Trash2 className="h-3.5 w-3.5 inline mr-1" />
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default ContactInquiries;
