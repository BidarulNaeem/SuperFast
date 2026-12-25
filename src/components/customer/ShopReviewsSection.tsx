import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { MessageSquare, Star, Trash2 } from 'lucide-react';
import { AppLang, Shop, ShopReview } from '../../types';
import { customerDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';

interface ShopReviewsSectionProps {
  shop: Shop;
  lang: AppLang;
}

export const ShopReviewsSection: React.FC<ShopReviewsSectionProps> = ({ shop, lang }) => {
  const { user, profile } = useAuth();
  const { notify } = useToast();

  const [reviews, setReviews] = useState<ShopReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [rating, setRating] = useState(5);
  const [hoverRating, setHoverRating] = useState(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const cacheKey = `superfast_shop_reviews_${shop.shopId}_v1`;

  useEffect(() => {
    const TTL_MS = 6 * 60 * 60 * 1000;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { ts: number; items: ShopReview[] };
        if (Array.isArray(parsed.items)) {
          setReviews(parsed.items);
          setLoading(false);
          if (Date.now() - Number(parsed.ts || 0) < TTL_MS) return;
        }
      }
    } catch {
      // Ignore cache read error
    }

    let active = true;
    setLoading(true);
    const q = query(
      collection(db, 'shopReviews'),
      where('shopId', '==', shop.shopId),
      limit(50)
    );
    void getDocs(q)
      .then((snap) => {
        if (!active) return;
        const list = snap.docs.map((d) => d.data() as ShopReview);
        list.sort((a, b) => b.reviewId.localeCompare(a.reviewId));
        setReviews(list);
        try {
          localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), items: list }));
        } catch {
          // Ignore quota error
        }
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        console.warn('Shop reviews fetch warning:', err instanceof Error ? err.message : err);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [shop.shopId, cacheKey]);

  const stats = useMemo(() => {
    if (reviews.length === 0) return { avg: 0, count: 0 };
    const sum = reviews.reduce((acc, r) => acc + (Number(r.rating) || 0), 0);
    return { avg: sum / reviews.length, count: reviews.length };
  }, [reviews]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!user || !profile) {
      setFormError(
        lang === 'bn'
          ? 'রিভিউ দিতে প্রথমে আপনার অ্যাকাউন্টে লগইন করুন।'
          : 'Please sign in to submit a review.'
      );
      return;
    }
    const cleanComment = comment.trim();
    if (cleanComment.length < 2) {
      setFormError(
        lang === 'bn' ? 'দয়া করে একটি সংক্ষিপ্ত মতামত লিখুন।' : 'Please write a brief comment.'
      );
      return;
    }
    setSubmitting(true);
    const reviewId = `REV-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    try {
      const payload = {
        reviewId,
        shopId: shop.shopId,
        customerId: user.uid,
        customerName: (profile.displayName || 'Customer').slice(0, 120),
        rating: Math.min(5, Math.max(1, Math.round(rating))),
        comment: cleanComment.slice(0, 600),
      };
      await setDoc(doc(db, 'shopReviews', reviewId), {
        ...payload,
        createdAt: serverTimestamp(),
      });
      setReviews((prev) => {
        const next = [payload as ShopReview, ...prev];
        try {
          localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), items: next }));
        } catch {
          // Ignore quota error
        }
        return next;
      });
      setComment('');
      setRating(5);
      notify(
        lang === 'bn' ? 'আপনার রেটিং ও মতামত প্রকাশিত হয়েছে।' : 'Your review has been posted.',
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `shopReviews/${reviewId}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (review: ShopReview) => {
    try {
      await deleteDoc(doc(db, 'shopReviews', review.reviewId));
      setReviews((prev) => {
        const next = prev.filter((r) => r.reviewId !== review.reviewId);
        try {
          localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), items: next }));
        } catch {
          // Ignore quota error
        }
        return next;
      });
      notify(lang === 'bn' ? 'রিভিউ মুছে ফেলা হয়েছে।' : 'Review deleted.', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `shopReviews/${review.reviewId}`);
    }
  };

  const activeStars = hoverRating || rating;

  return (
    <section className="border border-slate-200 rounded-xl bg-white p-5 sm:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h3 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-emerald-700" />
            {lang === 'bn' ? 'ক্রেতাদের রেটিং ও মতামত' : 'Customer Ratings & Comments'}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {shop.nameBn || shop.name}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm font-bold tabular-nums">
            <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
            {stats.count > 0 ? stats.avg.toFixed(1) : 'New'}
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {lang === 'bn' ? `${stats.count}টি মতামত` : `${stats.count} review${stats.count === 1 ? '' : 's'}`}
          </span>
        </div>
      </div>

      {/* Add Review Form */}
      <form onSubmit={handleSubmit} className="space-y-3 bg-slate-50/80 border border-slate-200 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-semibold text-slate-800">
            {lang === 'bn' ? 'আপনার রেটিং দিন:' : 'Your rating:'}
          </label>
          <div className="flex items-center gap-1" role="group" aria-label="Star rating">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                onClick={() => setRating(star)}
                onMouseEnter={() => setHoverRating(star)}
                onMouseLeave={() => setHoverRating(0)}
                className="p-0.5 cursor-pointer focus:outline-none"
                aria-label={`${star} star`}
              >
                <Star
                  className={`w-6 h-6 transition-colors ${
                    star <= activeStars
                      ? 'fill-amber-400 text-amber-400'
                      : 'text-slate-300'
                  }`}
                />
              </button>
            ))}
            <span className="ml-2 text-xs font-bold text-slate-700 tabular-nums">{rating}/5</span>
          </div>
        </div>

        <textarea
          rows={3}
          required
          maxLength={600}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={
            lang === 'bn'
              ? 'দোকানটির পণ্য ও সেবার মান সম্পর্কে আপনার মতামত লিখুন...'
              : 'Share your experience with this shop...'
          }
          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
        />

        {formError && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {formError}
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
          >
            {submitting
              ? lang === 'bn' ? 'প্রকাশ হচ্ছে...' : 'Posting...'
              : lang === 'bn' ? 'রিভিউ ও রেটিং জমা দিন' : 'Post Review'}
          </button>
        </div>
      </form>

      {/* Review List */}
      <div className="space-y-3">
        {loading ? (
          <p className="text-xs text-slate-500 text-center py-4">
            {lang === 'bn' ? 'মতামত লোড হচ্ছে...' : 'Loading reviews...'}
          </p>
        ) : reviews.length === 0 ? (
          <p className="text-sm text-slate-500 text-center py-6 border border-dashed border-slate-200 rounded-lg">
            {lang === 'bn'
              ? 'এখনো কোনো মতামত দেওয়া হয়নি। প্রথম রিভিউ দিন!'
              : 'No reviews yet. Be the first to review this shop!'}
          </p>
        ) : (
          reviews.map((rev) => (
            <div
              key={rev.reviewId}
              className="border border-slate-200 rounded-lg p-4 space-y-1.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">{rev.customerName}</p>
                  <div className="flex items-center gap-0.5 mt-0.5">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star
                        key={s}
                        className={`w-3.5 h-3.5 ${
                          s <= rev.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-200'
                        }`}
                      />
                    ))}
                  </div>
                </div>
                {user && rev.customerId === user.uid && (
                  <button
                    type="button"
                    onClick={() => void handleDelete(rev)}
                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                    aria-label="Delete review"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                {rev.comment}
              </p>
            </div>
          ))
        )}
      </div>
    </section>
  );
};
