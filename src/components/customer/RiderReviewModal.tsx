import React, { useEffect, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Star, X } from 'lucide-react';
import { AppLang, Order, RiderReview } from '../../types';
import { customerDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../Toast';

interface RiderReviewModalProps {
  order: Order;
  existingReview?: RiderReview;
  lang: AppLang;
  onClose: () => void;
  onSaved?: (review: RiderReview) => void;
}

export const RiderReviewModal: React.FC<RiderReviewModalProps> = ({
  order,
  existingReview,
  lang,
  onClose,
  onSaved,
}) => {
  const { user, profile } = useAuth();
  const { notify } = useToast();

  const [rating, setRating] = useState(existingReview?.rating ?? 5);
  const [hoverRating, setHoverRating] = useState(0);
  const [comment, setComment] = useState(existingReview?.comment ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setRating(existingReview?.rating ?? 5);
    setComment(existingReview?.comment ?? '');
  }, [existingReview]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!user || !order.riderId) return;
    if (rating < 1 || rating > 5) {
      setError(lang === 'bn' ? '১ থেকে ৫ এর মধ্যে রেটিং দিন।' : 'Select a rating from 1 to 5 stars.');
      return;
    }
    setSubmitting(true);
    const reviewId = existingReview?.reviewId || `RREV-${order.orderId}`;
    const savedData: RiderReview = {
      reviewId,
      orderId: order.orderId,
      riderId: order.riderId,
      riderName: (order.riderName || 'Rider').slice(0, 120),
      customerId: user.uid,
      customerName: (profile?.displayName || user.displayName || 'Customer').slice(0, 120),
      rating: Math.min(5, Math.max(1, Math.round(rating))),
      comment: comment.trim().slice(0, 600),
      createdAt: existingReview?.createdAt ?? serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'riderReviews', reviewId), savedData);
      onSaved?.({ ...savedData, createdAt: existingReview?.createdAt ?? Date.now() });
      notify(
        lang === 'bn'
          ? 'রাইডারের রেটিং ও মতামত সফলভাবে সংরক্ষিত হয়েছে।'
          : 'Rider rating and review saved.',
        'success'
      );
      onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `riderReviews/${reviewId}`);
      setError(
        lang === 'bn'
          ? 'রিভিউ সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।'
          : 'Could not save review. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const activeStars = hoverRating || rating;

  return (
    <div
      className="fixed inset-0 z-[85] bg-slate-900/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {lang === 'bn' ? 'রাইডারকে রেটিং ও রিভিউ দিন' : 'Rate Delivery Rider'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {order.riderName} · <span className="font-mono">{order.orderId}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-center space-y-2">
          <p className="text-xs font-medium text-slate-700">
            {lang === 'bn'
              ? 'ডেলিভারি সেবাটি আপনার কেমন লেগেছে?'
              : 'How was your delivery experience?'}
          </p>
          <div className="flex items-center justify-center gap-1.5">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                onClick={() => setRating(star)}
                onMouseEnter={() => setHoverRating(star)}
                onMouseLeave={() => setHoverRating(0)}
                className="p-1 cursor-pointer focus:outline-none"
                aria-label={`${star} star`}
              >
                <Star
                  className={`w-8 h-8 transition-colors ${
                    star <= activeStars
                      ? 'fill-amber-400 text-amber-400'
                      : 'text-slate-300'
                  }`}
                />
              </button>
            ))}
          </div>
          <p className="text-xs font-mono font-bold text-slate-800 tabular-nums">{rating} / 5</p>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            {lang === 'bn' ? 'মতামত (ঐচ্ছিক)' : 'Comment (optional)'}
          </label>
          <textarea
            rows={3}
            maxLength={600}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={
              lang === 'bn'
                ? 'সময়মতো ডেলিভারি ও রাইডারের আচরণ সম্পর্কে লিখুন...'
                : 'Share feedback about punctuality and service...'
            }
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700"
          />
        </div>

        {error && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            {lang === 'bn' ? 'বাতিল' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
          >
            {submitting
              ? lang === 'bn'
                ? 'সংরক্ষণ হচ্ছে...'
                : 'Saving...'
              : existingReview
                ? lang === 'bn'
                  ? 'রিভিউ আপডেট করুন'
                  : 'Update Review'
                : lang === 'bn'
                  ? 'রেটিং জমা দিন'
                  : 'Submit Rating'}
          </button>
        </div>
      </form>
    </div>
  );
};
