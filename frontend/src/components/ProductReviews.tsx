import React, { useRef, useEffect, useState, useCallback } from 'react';
import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';

interface Review {
  _id: string;
  rating: number;
  title?: string;
  comment: string;
  isVerifiedPurchase: boolean;
  helpful?: { count: number };
  createdAt: string;
  user?: { name?: string };
}

interface ReviewsData {
  reviews: Review[];
  pagination: { currentPage: number; totalPages: number; totalReviews: number; hasNext: boolean };
  ratingDistribution: Record<number, number>;
}

const Stars: React.FC<{ value: number; size?: string }> = ({ value, size = 'w-4 h-4' }) => (
  <div className="flex">
    {[1, 2, 3, 4, 5].map((star) => (
      <svg key={star} className={`${size} ${star <= value ? 'text-yellow-400' : 'text-gray-200'}`} fill="currentColor" viewBox="0 0 20 20">
        <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
      </svg>
    ))}
  </div>
);

const ProductReviews: React.FC<{ productId: string }> = ({ productId }) => {
  const [data, setData] = useState<ReviewsData | null>(null);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState('recent');
  const [loading, setLoading] = useState(true);
  const [canReview, setCanReview] = useState<{ canReview: boolean; reason?: string } | null>(null);
  const [showForm, setShowForm] = useState(false);
  // 0 = no selection — a tapless submit must not silently post five stars.
  const [rating, setRating] = useState(0);
  const [title, setTitle] = useState('');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);

  const token = localStorage.getItem('token');
  const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};

  const load = useCallback(async (pageNum: number, append = false) => {
    try {
      const res = await axios.get(`${API_BASE_URL}/reviews/product/${productId}`, {
        params: { page: pageNum, limit: 10, sort },
      });
      if (res.data?.success) {
        const incoming: ReviewsData = res.data.data;
        setData(prev => append && prev
          ? { ...incoming, reviews: [...prev.reviews, ...incoming.reviews] }
          : incoming);
      }
    } catch {
      // reviews are non-critical — fail quietly
    } finally {
      setLoading(false);
    }
  }, [productId, sort]);

  useEffect(() => {
    setLoading(true);
    setPage(1);
    load(1);
  }, [load]);

  // React Router reuses this component instance when only the product param
  // changes — without a reset, the submission success banner (and any draft)
  // from product A leaks onto product B's page, telling the customer a review
  // they never wrote was submitted.
  useEffect(() => {
    setSubmitted(false);
    setSubmitMessage(null);
    setFormError(null);
    setShowForm(false);
    setTitle('');
    setComment('');
    setRating(5);
  }, [productId]);

  useEffect(() => {
    if (!token) return;
    axios.get(`${API_BASE_URL}/reviews/can-review/${productId}`, { headers: authHeaders })
      .then(res => setCanReview(res.data?.data || null))
      .catch(() => setCanReview(null));
  }, [productId, token]);

  const submitReview = async () => {
    if (!rating) {
      setFormError('Please select a star rating');
      return;
    }
    if (!comment.trim()) {
      setFormError('Please write a review comment');
      return;
    }
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setFormError(null);
    try {
      const res = await axios.post(`${API_BASE_URL}/reviews`, {
        productId,
        rating,
        title: title.trim() || undefined,
        comment: comment.trim(),
        orderId: canReview && (canReview as any).orderId ? (canReview as any).orderId : undefined,
      }, { headers: authHeaders });
      if (res.data?.success) {
        setSubmitted(true);
        setSubmitMessage(res.data.message || null);
        setShowForm(false);
        setComment('');
        setTitle('');
        load(1);
      } else {
        setFormError(res.data?.message || 'Could not submit review');
      }
    } catch (err: any) {
      setFormError(err.response?.data?.message || 'Could not submit review');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const total = data?.pagination.totalReviews || 0;
  const dist = data?.ratingDistribution || { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  const distTotal = Math.max(1, Object.values(dist).reduce((a, b) => a + b, 0));

  if (loading && !data) {
    return (
      <div className="mt-10 border-t border-gray-200 pt-8">
        <p className="text-sm text-gray-500">Loading reviews…</p>
      </div>
    );
  }

  return (
    <div className="mt-10 border-t border-gray-200 pt-8">
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <h2 className="text-lg font-semibold text-black" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
          Customer Reviews {total > 0 && <span className="text-gray-500 font-normal">({total})</span>}
        </h2>
        <div className="flex items-center gap-2">
          {total > 0 && (
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className="text-sm border border-gray-200 rounded-lg px-2 py-1.5"
            >
              <option value="recent">Most recent</option>
              <option value="highest">Highest rated</option>
              <option value="lowest">Lowest rated</option>
              <option value="helpful">Most helpful</option>
            </select>
          )}
          {token && canReview && !canReview.canReview && canReview.reason === 'already_reviewed' && !submitted && (
            <span className="text-xs text-gray-500 border border-gray-200 rounded-lg px-3 py-1.5">
              You&#39;ve already reviewed this product
            </span>
          )}
          {token && canReview?.canReview && !submitted && (
            <button
              onClick={() => setShowForm(!showForm)}
              className="text-sm bg-black text-white px-4 py-1.5 rounded-lg hover:bg-gray-800"
            >
              Write a review
            </button>
          )}
        </div>
      </div>

      {submitted && (
        <div className="mb-4 p-3 bg-green-50 text-green-700 text-sm rounded-lg">
          {submitMessage || 'Thank you! Your review has been submitted.'}
        </div>
      )}

      {showForm && (
        <div className="mb-6 p-4 border border-gray-200 rounded-lg">
          <div className="flex items-center gap-1 mb-3">
            {[1, 2, 3, 4, 5].map((star) => (
              <button key={star} onClick={() => setRating(star)} aria-label={`Rate ${star} out of 5 stars`} className="focus:outline-none">
                <svg className={`w-6 h-6 ${star <= rating ? 'text-yellow-400' : 'text-gray-200'}`} fill="currentColor" viewBox="0 0 20 20">
                  <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                </svg>
              </button>
            ))}
          </div>
          <input aria-label="Review title"
            type="text"
            placeholder="Review title (optional)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={100}
            className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 mb-2"
          />
          <textarea
            placeholder="Share your experience with this product"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={1000}
            rows={3}
            className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 mb-2 resize-none"
          />
          {formError && <p className="text-sm text-red-600 mb-2">{formError}</p>}
          <div className="flex gap-2">
            <button
              onClick={submitReview}
              disabled={submitting}
              className="text-sm bg-black text-white px-4 py-2 rounded-lg hover:bg-gray-800 disabled:opacity-50"
            >
              {submitting ? 'Submitting…' : 'Submit review'}
            </button>
            <button onClick={() => setShowForm(false)} className="text-sm px-4 py-2 border border-gray-200 rounded-lg">
              Cancel
            </button>
          </div>
        </div>
      )}

      {total === 0 ? (
        <p className="text-sm text-gray-500">No reviews yet. Be the first to share your experience.</p>
      ) : (
        <>
          {/* Rating distribution */}
          <div className="mb-6 max-w-xs space-y-1">
            {[5, 4, 3, 2, 1].map((star) => (
              <div key={star} className="flex items-center gap-2 text-xs text-gray-500">
                <span className="w-3">{star}</span>
                <svg className="w-3 h-3 text-yellow-400" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                </svg>
                <div className="flex-1 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                  <div className="h-full bg-yellow-400 rounded-full" style={{ width: `${((dist[star] || 0) / distTotal) * 100}%` }} />
                </div>
                <span className="w-6 text-right">{dist[star] || 0}</span>
              </div>
            ))}
          </div>

          {/* Review list */}
          <div className="space-y-5">
            {data?.reviews.map((review) => (
              <div key={review._id} className="border-b border-gray-100 pb-5">
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <Stars value={review.rating} size="w-3.5 h-3.5" />
                  {review.title && <span className="text-sm font-medium text-black">{review.title}</span>}
                </div>
                <p className="text-sm text-gray-700 mb-2 whitespace-pre-wrap">{review.comment}</p>
                <div className="flex items-center gap-3 text-xs text-gray-500">
                  <span>{review.user?.name || 'Customer'}</span>
                  {review.isVerifiedPurchase && (
                    <span className="text-green-600 font-medium">Verified purchase</span>
                  )}
                  <span>{new Date(review.createdAt).toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' })}</span>
                  {(review.helpful?.count ?? 0) > 0 && (
                    <span>{review.helpful!.count} found helpful</span>
                  )}
                  {token && (
                    <button
                      onClick={async () => {
                        try {
                          await axios.post(`${API_BASE_URL}/reviews/${review._id}/helpful`, {}, { headers: authHeaders });
                          setData(prev => prev ? {
                            ...prev,
                            reviews: prev.reviews.map(r => r._id === review._id
                              ? { ...r, helpful: { count: (r.helpful?.count ?? 0) + 1 } }
                              : r),
                          } : prev);
                        } catch { /* already voted or network error — ignore */ }
                      }}
                      className="text-xs text-gray-500 hover:text-black underline underline-offset-2"
                    >
                      Helpful?
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {data?.pagination.hasNext && (
            <button
              onClick={() => {
                const next = page + 1;
                setPage(next);
                load(next, true);
              }}
              className="mt-5 text-sm border border-gray-200 rounded-lg px-4 py-2 hover:bg-gray-50"
            >
              Load more reviews
            </button>
          )}
        </>
      )}
    </div>
  );
};

export default ProductReviews;
