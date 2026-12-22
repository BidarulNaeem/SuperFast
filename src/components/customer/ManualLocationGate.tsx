import React, { useMemo, useState } from 'react';
import { ArrowRight, MapPin } from 'lucide-react';
import { AppLang, LocationNode, SelectedLocationChain } from '../../types';
import { COPY } from '../../lib/i18n';
import { getLocationLabel, resolveLocationChain } from '../../lib/locations';
import { GENERATED_IMAGES } from '../../lib/seedData';
import { SafeImage } from '../SafeImage';
import { SearchableLocationSelect } from '../SearchableLocationSelect';

interface ManualLocationGateProps {
  lang: AppLang;
  locations: LocationNode[];
  loading: boolean;
  onLocationConfirmed: (chain: SelectedLocationChain, label: string) => void;
  onOpenAdminPortal?: () => void;
}

export const ManualLocationGate: React.FC<ManualLocationGateProps> = ({
  lang,
  locations,
  loading,
  onLocationConfirmed,
  onOpenAdminPortal,
}) => {
  const t = COPY[lang];
  const [selection, setSelection] = useState<SelectedLocationChain>({
    districtId: '',
    upazilaId: '',
    unionVillageId: '',
    neighborhoodId: '',
  });
  const [error, setError] = useState('');

  const activeNeighborhoods = useMemo(
    () => locations.filter((l) => l.type === 'neighborhood' && l.isActive),
    [locations]
  );

  const checkResult = useMemo(() => {
    if (!selection.neighborhoodId) return null;
    return resolveLocationChain(selection, locations);
  }, [selection, locations]);

  const handleConfirm = () => {
    const verified = resolveLocationChain(selection, locations);
    if (!verified.valid) {
      setError(verified.reason || 'Please select a valid active location hierarchy.');
      return;
    }
    setError('');
    const label = getLocationLabel(selection, locations, lang);
    onLocationConfirmed(selection, label);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 lg:py-14">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
        <div className="lg:col-span-7 space-y-6">
          <div>
            <p className="text-xs font-medium text-emerald-800 mb-2">
              {lang === 'bn' ? 'বাংলাদেশ হাইপারলোকাল মার্কেটপ্লেস' : 'Bangladesh hyperlocal marketplace'}
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-[1.15]">
              {t.locationPickerTitle}
            </h1>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed mt-3 max-w-xl">
              {t.locationPickerDesc}
            </p>
          </div>

          <div className="border border-slate-200 rounded-xl p-5 sm:p-6 bg-white space-y-4 shadow-xs">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <MapPin className="w-4 h-4 text-emerald-700 shrink-0" />
              {lang === 'bn'
                ? 'জেলা → উপজেলা → গ্রাম/ইউনিয়ন → পাড়া/মহল্লা'
                : 'District → Upazila → Village/Union → Neighborhood/Mohalla'}
            </div>

            <SearchableLocationSelect
              lang={lang}
              locations={locations}
              value={selection}
              onChange={(next) => {
                setSelection(next);
                setError('');
              }}
              activeOnly
              loading={loading}
            />

            {error && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={!selection.neighborhoodId || !checkResult?.valid}
                onClick={handleConfirm}
                className="inline-flex items-center gap-2 px-6 py-3 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-40 transition-colors cursor-pointer"
              >
                {t.continueWithLocation}
                <ArrowRight className="w-4 h-4" />
              </button>

              {onOpenAdminPortal && (
                <button
                  type="button"
                  onClick={onOpenAdminPortal}
                  className="px-4 py-3 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  {lang === 'bn' ? 'অ্যাডমিন পোর্টাল' : 'Admin portal'}
                </button>
              )}
            </div>
          </div>

          <div className="pt-2">
            <p className="text-xs font-medium text-slate-500 mb-2">{t.activeLocationsHeading}</p>
            {loading ? (
              <p className="text-xs text-slate-400">{lang === 'bn' ? 'লোড হচ্ছে...' : 'Loading active locations...'}</p>
            ) : activeNeighborhoods.length === 0 ? (
              <p className="text-xs text-slate-500">
                {lang === 'bn'
                  ? 'অ্যাডমিন এখনো কোনো লোকেশন সক্রিয় করেননি। অ্যাডমিন পোর্টাল থেকে বগুড়া → বগুড়া সদর → মাটিডালী চালু করা যাবে।'
                  : 'No active delivery locations have been published yet. Use Super Admin → Location Management to create and activate locations.'}
              </p>
            ) : (
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-700">
                {activeNeighborhoods.map((node, idx) => (
                  <span key={node.locationId} className="inline-flex items-center gap-3">
                    <span className="font-medium text-slate-900">
                      {lang === 'bn' ? node.nameBn || node.name : node.name}
                    </span>
                    {idx < activeNeighborhoods.length - 1 && (
                      <span aria-hidden="true" className="text-slate-300">·</span>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-xl overflow-hidden border border-slate-200 relative aspect-[4/3] lg:aspect-[4/5]">
            <SafeImage
              src={GENERATED_IMAGES.heroGrocery}
              alt="SuperFast hyperlocal neighborhood grocery delivery"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/80 via-slate-950/35 to-transparent p-6 text-white">
              <p className="text-xs font-medium text-emerald-300 mb-1">
                {lang === 'bn' ? 'স্বচ্ছ ওজন-ভিত্তিক চার্জ' : 'Transparent weight-based delivery'}
              </p>
              <p className="text-lg font-bold leading-snug">
                {lang === 'bn'
                  ? '০–৩০ কেজি অর্ডারে ডেলিভারি চার্জ মাত্র ৳২০ (রাইডার ৳১৫ · প্ল্যাটফর্ম ৳৫)'
                  : '0–30 kg orders delivered for ৳20 (৳15 rider · ৳5 platform)'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
