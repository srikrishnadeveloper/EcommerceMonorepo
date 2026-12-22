import React, { useState, useEffect, useCallback } from 'react';
import { Button } from '../components/ui/button';
import toast from 'react-hot-toast';
import { authFetch } from '../services/api';
import { Trash2, RefreshCw, AlertTriangle } from 'lucide-react';

interface ClientErrorRow {
  _id: string;
  message: string;
  stack?: string;
  url?: string;
  userAgent?: string;
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

const formatWhen = (iso: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};

// Storefront crash visibility: the telemetry intake groups identical crashes
// into one row each, so this page answers "what is breaking for customers
// right now, and how often?" — the question the fleet previously could not
// answer at all.
const ErrorManagement: React.FC = () => {
  const [errors, setErrors] = useState<ClientErrorRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadErrors = useCallback(async () => {
    try {
      setIsLoading(true);
      const response = await authFetch('/client-errors');
      const data = await response.json();
      if (data.success) {
        setErrors(data.data || []);
      } else {
        toast.error(data.message || 'Failed to load error reports');
      }
    } catch {
      toast.error('Failed to load error reports');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadErrors();
  }, [loadErrors]);

  const handleDelete = async (id: string) => {
    try {
      setBusyId(id);
      const response = await authFetch(`/client-errors/${id}`, { method: 'DELETE' });
      const data = await response.json();
      if (data.success) {
        setErrors((prev) => prev.filter((row) => row._id !== id));
        toast.success('Error entry cleared');
      } else {
        toast.error(data.message || 'Failed to clear entry');
      }
    } catch {
      toast.error('Failed to clear entry');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-400" />
            Storefront crash reports
          </h2>
          <p className="text-sm text-muted-foreground">
            Crashes reported by the live storefront, grouped by defect. Count is how many times the same crash has been seen.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={loadErrors} disabled={isLoading}>
          <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {isLoading && errors.length === 0 ? (
        <div className="text-sm text-muted-foreground py-8 text-center">Loading error reports…</div>
      ) : errors.length === 0 ? (
        <div className="text-sm text-muted-foreground py-8 text-center border border-border rounded-lg">
          No crash reports — the storefront is running clean.
        </div>
      ) : (
        <div className="space-y-2">
          {errors.map((row) => (
            <div key={row._id} className="border border-border rounded-lg p-3 bg-card">
              <div className="flex items-start justify-between gap-3">
                <button
                  className="flex-1 text-left"
                  onClick={() => setExpandedId((cur) => (cur === row._id ? null : row._id))}
                >
                  <div className="text-sm font-medium text-foreground break-all">{row.message}</div>
                  <div className="text-xs text-muted-foreground mt-1 flex flex-wrap gap-x-3">
                    <span>{row.count}× seen</span>
                    <span>last {formatWhen(row.lastSeenAt)}</span>
                    {row.url && <span className="break-all">{row.url}</span>}
                  </div>
                </button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleDelete(row._id)}
                  disabled={busyId === row._id}
                  aria-label="Clear error entry"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
              {expandedId === row._id && (
                <div className="mt-3 space-y-2">
                  {row.stack && (
                    <pre className="text-xs bg-muted p-2 rounded overflow-x-auto whitespace-pre-wrap break-all">{row.stack}</pre>
                  )}
                  {row.userAgent && (
                    <div className="text-xs text-muted-foreground">{row.userAgent}</div>
                  )}
                  <div className="text-xs text-muted-foreground">first seen {formatWhen(row.firstSeenAt)}</div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default ErrorManagement;
