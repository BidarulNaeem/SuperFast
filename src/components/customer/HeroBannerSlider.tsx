import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { AppLang, HeroSlide } from '../../types';
import { SafeImage } from '../SafeImage';

interface HeroBannerSliderProps {
  slides: HeroSlide[];
  locationLabel?: string;
  lang: AppLang;
  onSelectCategory: (targetCategory: string) => void;
}

const AUTO_ADVANCE_MS = 5000;

export const HeroBannerSlider: React.FC<HeroBannerSliderProps> = ({
  slides,
  locationLabel,
  lang,
  onSelectCategory,
}) => {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  const count = slides.length;
  const safeIndex = count > 0 ? index % count : 0;

  useEffect(() => {
    if (count <= 1 || paused) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setIndex((prev) => (prev + 1) % count);
    }, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [count, paused]);

  useEffect(() => {
    if (index >= count && count > 0) setIndex(0);
  }, [count, index]);

  if (count === 0) return null;

  const goPrev = () => setIndex((prev) => (prev - 1 + count) % count);
  const goNext = () => setIndex((prev) => (prev + 1) % count);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    setPaused(true);
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const startX = touchStartXRef.current;
    touchStartXRef.current = null;
    setPaused(false);
    if (startX === null || count <= 1) return;
    const endX = e.changedTouches[0]?.clientX ?? startX;
    const delta = endX - startX;
    if (Math.abs(delta) > 45) {
      if (delta < 0) goNext();
      else goPrev();
    }
  };

  return (
    <div
      className="rounded-xl overflow-hidden border border-slate-200 relative min-h-[220px] sm:min-h-[270px] bg-slate-900 select-none group"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <div
        className="flex h-full min-h-[220px] sm:min-h-[270px] transition-transform duration-500 ease-out"
        style={{ transform: `translateX(-${safeIndex * 100}%)` }}
      >
        {slides.map((slide) => {
          const btnText =
            slide.buttonLabel?.trim() || (lang === 'bn' ? 'দোকান দেখুন' : 'Explore Shops');
          return (
            <div
              key={slide.slideId}
              className="relative w-full shrink-0 min-h-[220px] sm:min-h-[270px] flex flex-col justify-end"
            >
              <SafeImage
                src={slide.imageUrl}
                alt={slide.title || 'SuperFast banner'}
                className="absolute inset-0 w-full h-full object-cover"
              />
              <div className="relative z-10 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-transparent p-5 sm:p-7 pt-16 flex flex-col items-start justify-end gap-2">
                {locationLabel && (
                  <p className="text-[11px] sm:text-xs font-medium text-emerald-300">
                    {locationLabel}
                  </p>
                )}
                {slide.title?.trim() && (
                  <h1 className="font-display text-xl sm:text-3xl font-bold text-white leading-tight max-w-xl">
                    {slide.title}
                  </h1>
                )}
                {slide.description?.trim() && (
                  <p className="text-xs sm:text-sm text-slate-200 max-w-lg leading-relaxed">
                    {slide.description}
                  </p>
                )}
                <div className="pt-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectCategory(slide.targetCategory || 'All')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold shadow-sm transition-colors cursor-pointer"
                  >
                    {btnText}
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {count > 1 && (
        <>
          <button
            type="button"
            onClick={goPrev}
            aria-label={lang === 'bn' ? 'আগের ব্যানার' : 'Previous banner'}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 z-20 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-slate-950/55 hover:bg-slate-950/80 text-white flex items-center justify-center transition-opacity sm:opacity-0 sm:group-hover:opacity-100 cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={goNext}
            aria-label={lang === 'bn' ? 'পরের ব্যানার' : 'Next banner'}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 z-20 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-slate-950/55 hover:bg-slate-950/80 text-white flex items-center justify-center transition-opacity sm:opacity-0 sm:group-hover:opacity-100 cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>

          <div className="absolute bottom-3 right-4 z-20 flex items-center gap-1.5">
            {slides.map((s, i) => (
              <button
                key={s.slideId}
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`${lang === 'bn' ? 'স্লাইড' : 'Slide'} ${i + 1}`}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                  i === safeIndex ? 'w-6 bg-emerald-400' : 'w-2 bg-white/55 hover:bg-white/85'
                }`}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
};
