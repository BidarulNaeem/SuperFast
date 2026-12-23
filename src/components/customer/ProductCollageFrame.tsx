import React from 'react';
import { ProductVariant } from '../../types';
import { SafeImage } from '../SafeImage';

interface ProductCollageFrameProps {
  variants: ProductVariant[];
  fallbackSrc?: string;
  alt: string;
  className?: string;
  showLabels?: boolean;
}

/**
 * Renders 1–4 product variant photos neatly inside a crisp framed collage grid.
 * Used on customer cards, the initial slide of the product detail modal, and Admin previews.
 */
export const ProductCollageFrame: React.FC<ProductCollageFrameProps> = ({
  variants,
  fallbackSrc,
  alt,
  className = 'w-full h-full',
  showLabels = false,
}) => {
  const active = variants.slice(0, 4);

  if (active.length === 0) {
    return (
      <div className={`relative overflow-hidden bg-slate-50 ${className}`}>
        <SafeImage src={fallbackSrc} alt={alt} className="w-full h-full object-cover" />
      </div>
    );
  }

  if (active.length === 1) {
    return (
      <div className={`relative overflow-hidden bg-slate-50 ${className}`}>
        <SafeImage
          src={active[0].imageUrl || fallbackSrc}
          alt={`${alt} - ${active[0].label}`}
          className="w-full h-full object-cover"
        />
        {showLabels && active[0].label && (
          <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-slate-900/75 text-white text-[10px] font-semibold">
            {active[0].label}
          </span>
        )}
      </div>
    );
  }

  if (active.length === 2) {
    return (
      <div className={`relative grid grid-cols-2 gap-[2px] bg-slate-200 p-[2px] overflow-hidden ${className}`}>
        {active.map((v) => (
          <div key={v.variantId} className="relative bg-white overflow-hidden">
            <SafeImage
              src={v.imageUrl || fallbackSrc}
              alt={`${alt} - ${v.label}`}
              className="w-full h-full object-cover"
            />
            {showLabels && v.label && (
              <span className="absolute bottom-1 left-1 right-1 truncate px-1 py-0.5 rounded bg-slate-900/70 text-white text-[9px] font-semibold text-center">
                {v.label}
              </span>
            )}
          </div>
        ))}
      </div>
    );
  }

  if (active.length === 3) {
    return (
      <div className={`relative grid grid-cols-2 grid-rows-2 gap-[2px] bg-slate-200 p-[2px] overflow-hidden ${className}`}>
        <div className="relative row-span-2 bg-white overflow-hidden">
          <SafeImage
            src={active[0].imageUrl || fallbackSrc}
            alt={`${alt} - ${active[0].label}`}
            className="w-full h-full object-cover"
          />
          {showLabels && active[0].label && (
            <span className="absolute bottom-1 left-1 right-1 truncate px-1 py-0.5 rounded bg-slate-900/70 text-white text-[9px] font-semibold text-center">
              {active[0].label}
            </span>
          )}
        </div>
        {active.slice(1, 3).map((v) => (
          <div key={v.variantId} className="relative bg-white overflow-hidden">
            <SafeImage
              src={v.imageUrl || fallbackSrc}
              alt={`${alt} - ${v.label}`}
              className="w-full h-full object-cover"
            />
            {showLabels && v.label && (
              <span className="absolute bottom-1 left-1 right-1 truncate px-1 py-0.5 rounded bg-slate-900/70 text-white text-[9px] font-semibold text-center">
                {v.label}
              </span>
            )}
          </div>
        ))}
      </div>
    );
  }

  // 4 photos: crisp 2x2 framed collage
  return (
    <div className={`relative grid grid-cols-2 grid-rows-2 gap-[2px] bg-slate-200 p-[2px] overflow-hidden ${className}`}>
      {active.map((v) => (
        <div key={v.variantId} className="relative bg-white overflow-hidden">
          <SafeImage
            src={v.imageUrl || fallbackSrc}
            alt={`${alt} - ${v.label}`}
            className="w-full h-full object-cover"
          />
          {showLabels && v.label && (
            <span className="absolute bottom-1 left-1 right-1 truncate px-1 py-0.5 rounded bg-slate-900/70 text-white text-[9px] font-semibold text-center">
              {v.label}
            </span>
          )}
        </div>
      ))}
    </div>
  );
};
