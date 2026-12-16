import React, { useState, useEffect, useCallback } from 'react';
import { Button } from '../components/ui/button';
import toast from 'react-hot-toast';
import { authFetch } from '../services/api';
import { Trash2, Star, CheckCircle, XCircle, Clock } from 'lucide-react';

interface Review {
  _id: string;
  rating: number;
  title?: string;
  comment: string;
  status: 'pending' | 'approved' | 'rejected';
  isVerifiedPurchase?: boolean;
  helpfulCount?: number;
  createdAt: string;
  product?: { _id: string; name: string; images?: string[] };
  user?: { _id: string; name: string; email: string };
}

type StatusFilter = 'all' | 'pending' | 'approved' | 'rejected';

const statusBadge = (status: string) => {
  if (status === 'approved') return 'bg-green-500/10 text-green-400 border-green-500/20';
  if (status === 'rejected') return 'bg-red-500/10 text-red-400 border-red-500/20';
  return 'bg-amber-500/10 text-amber-400 border-amber-500/20';
};

const ReviewManagement: React.FC = () => {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [counts, setCounts] = useState({ pending: 0, approved: 0, rejected: 0 });
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadReviews = useCallback(async () => {
    try {
      setIsLoading(true);
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const response = await authFetch(`/admin/reviews?${params}`);
      const data = await response.json();
      if (data.success) {
        setReviews(data.data || []);
        setCounts(data.counts || { pending: 0, approved: 0, rejected: 0 });
        setPages(data.pagination?.pages || 1);
      } else {
        toast.error(data.message || 'Failed to load reviews');
      }
    } catch {
      toast.error('Failed to load reviews');
    } finally {
      setIsLoading(false);
    }
  }, [page, statusFilter]);

  useEffect(() => {
    loadReviews();
  }, [loadReviews]);

  const updateStatus = async (id: string, status: string) => {
    setBusyId(id);
    try {
      const response = await authFetch(`/admin/reviews/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await response.json();
      if (data.success) {
        toast.success(`Review ${status}`);
        loadReviews();
      } else {
        toast.error(data.message || 'Failed to update review');
      }
    } catch {
      toast.error('Failed to update review');
    } finally {
      setBusyId(null);
    }
  };

  const deleteReview = async (id: string) => {
    if (!window.confirm('Permanently delete this review?')) return;
    setBusyId(id);
    try {
      const response = await authFetch(`/admin/reviews/${id}`, { method: 'DELETE' });
      const data = await response.json();
      if (data.success) {
        toast.success('Review deleted');
        loadReviews();
      } else {
        toast.error(data.message || 'Failed to delete review');
      }
    } catch {
      toast.error('Failed to delete review');
    } finally {
      setBusyId(null);
    }
  };

  const renderStars = (rating: number) => (
    <span className="inline-flex items-center">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={`h-3.5 w-3.5 ${n <= rating ? 'fill-yellow-400 text-yellow-400' : 'text-muted-foreground'}`} />
      ))}
    </span>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Review Moderation</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Approve, reject, or remove customer reviews. Changes update product ratings immediately.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {(['all', 'pending', 'approved', 'rejected'] as const).map((s) => (
          <button
            key={s}
            onClick={() => { setStatusFilter(s); setPage(1); }}
            className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
              statusFilter === s
                ? 'bg-muted text-foreground border-border'
                : 'text-muted-foreground border-transparent hover:bg-muted'
            }`}
          >
            {s.charAt(0).toUpperCase() + s.slice(1)}
            {s !== 'all' && ` (${counts[s]})`}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">Loading reviews…</div>
      ) : reviews.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">No reviews found for this filter.</div>
      ) : (
        <div className="space-y-3">
          {reviews.map((review) => (
            <div key={review._id} className="bg-card border border-border rounded-md p-4">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    {renderStars(review.rating)}
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-sm text-xs font-medium border ${statusBadge(review.status)}`}>
                      {review.status}
                    </span>
                    {review.isVerifiedPurchase && (
                      <span className="text-xs text-green-400">Verified purchase</span>
                    )}
                  </div>
                  {review.title && <div className="font-medium text-foreground text-sm">{review.title}</div>}
                  <p className="text-sm text-muted-foreground whitespace-pre-wrap">{review.comment}</p>
                  <div className="text-xs text-muted-foreground flex items-center gap-3 flex-wrap">
                    <span>
                      on <span className="text-foreground">{review.product?.name || 'deleted product'}</span>
                    </span>
                    <span>
                      by <span className="text-foreground">{review.user?.name || 'unknown'}</span>
                      {review.user?.email ? ` (${review.user.email})` : ''}
                    </span>
                    <span>{new Date(review.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                    {(review.helpfulCount ?? 0) > 0 && <span>{review.helpfulCount} helpful votes</span>}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {review.status !== 'approved' && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId === review._id}
                      onClick={() => updateStatus(review._id, 'approved')}
                      title="Approve"
                    >
                      <CheckCircle className="h-4 w-4 text-green-400" />
                    </Button>
                  )}
                  {review.status !== 'rejected' && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId === review._id}
                      onClick={() => updateStatus(review._id, 'rejected')}
                      title="Reject"
                    >
                      <XCircle className="h-4 w-4 text-red-400" />
                    </Button>
                  )}
                  {review.status !== 'pending' && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId === review._id}
                      onClick={() => updateStatus(review._id, 'pending')}
                      title="Move to pending"
                    >
                      <Clock className="h-4 w-4 text-amber-400" />
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busyId === review._id}
                    onClick={() => deleteReview(review._id)}
                    title="Delete permanently"
                  >
                    <Trash2 className="h-4 w-4 text-muted-foreground" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-center gap-2 pt-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">Page {page} of {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
};

export default ReviewManagement;
