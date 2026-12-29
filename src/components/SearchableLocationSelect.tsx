import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, RotateCcw, Search, X } from 'lucide-react';
import { AppLang, LocationNode, SelectedLocationChain } from '../types';
import { COPY } from '../lib/i18n';
import { formatLocationName } from '../lib/locations';

interface SearchableDropdownProps {
  label: string;
  placeholder: string;
  items: LocationNode[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  loading?: boolean;
  lang: AppLang;
  emptyText: string;
}

const SearchableDropdown: React.FC<SearchableDropdownProps> = ({
  label,
  placeholder,
  items,
  value,
  onChange,
  disabled = false,
  loading = false,
  lang,
  emptyText,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const selected = useMemo(() => items.find((i) => i.locationId === value) || null, [items, value]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.nameBn || '').toLowerCase().includes(q) ||
        item.locationId.toLowerCase().includes(q)
    );
  }, [items, query]);

  return (
    <div ref={wrapperRef} className="relative">
      <label className="block text-[11px] font-medium text-slate-600 mb-1">{label}</label>
      <button
        type="button"
        disabled={disabled || loading}
        onClick={() => {
          setOpen((prev) => !prev);
          setQuery('');
        }}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm border rounded-lg text-left transition-colors ${
          disabled || loading
            ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
            : 'bg-white border-slate-300 text-slate-900 hover:border-emerald-700/60 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-700 cursor-pointer'
        }`}
      >
        <span className="truncate">
          {loading
            ? lang === 'bn'
              ? 'লোড হচ্ছে...'
              : 'Loading...'
            : selected
              ? `${formatLocationName(selected, lang)}${!selected.isActive ? ' [Inactive]' : ''}`
              : placeholder}
        </span>
        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
      </button>

      {open && !disabled && !loading && (
        <div className="absolute z-50 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden">
          <div className="p-2 border-b border-slate-100 flex items-center gap-2 bg-slate-50">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={lang === 'bn' ? 'বাংলা বা ইংরেজিতে খুঁজুন...' : 'Search in Bengali or English...'}
              className="w-full bg-transparent text-xs text-slate-900 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <ul className="max-h-52 overflow-y-auto divide-y divide-slate-50">
            {filtered.length === 0 ? (
              <li className="px-3 py-3 text-xs text-slate-500 text-center">{emptyText}</li>
            ) : (
              filtered.map((item) => {
                const isSelected = item.locationId === value;
                return (
                  <li key={item.locationId}>
                    <button
                      type="button"
                      onClick={() => {
                        onChange(item.locationId);
                        setOpen(false);
                        setQuery('');
                      }}
                      className={`w-full px-3 py-2 text-xs text-left flex items-center justify-between gap-2 hover:bg-emerald-50 cursor-pointer ${
                        isSelected ? 'bg-emerald-50/70 text-emerald-900 font-semibold' : 'text-slate-800'
                      }`}
                    >
                      <span className="truncate">
                        {formatLocationName(item, lang)}
                        {!item.isActive ? ' [Inactive]' : ''}
                      </span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
};

interface SearchableLocationSelectProps {
  lang: AppLang;
  locations: LocationNode[];
  value: SelectedLocationChain;
  onChange: (next: SelectedLocationChain) => void;
  activeOnly?: boolean;
  loading?: boolean;
  compact?: boolean;
  showReset?: boolean;
  disabled?: boolean;
  neighborhoodLabel?: string;
  neighborhoodPlaceholder?: string;
  hideNeighborhood?: boolean;
  customFourthField?: React.ReactNode;
}

export const SearchableLocationSelect: React.FC<SearchableLocationSelectProps> = ({
  lang,
  locations,
  value,
  onChange,
  activeOnly = true,
  loading = false,
  compact = false,
  showReset = true,
  disabled = false,
  neighborhoodLabel,
  neighborhoodPlaceholder,
  hideNeighborhood = false,
  customFourthField,
}) => {
  const t = COPY[lang];

  const pool = useMemo(
    () => (activeOnly ? locations.filter((l) => l.isActive) : locations),
    [locations, activeOnly]
  );

  const districts = useMemo(() => pool.filter((l) => l.type === 'district'), [pool]);

  const upazilas = useMemo(() => {
    if (!value.districtId) return [];
    return pool.filter((l) => l.type === 'upazila' && l.parentId === value.districtId);
  }, [pool, value.districtId]);

  const unionVillages = useMemo(() => {
    if (!value.upazilaId) return [];
    return pool.filter((l) => l.type === 'union_village' && l.parentId === value.upazilaId);
  }, [pool, value.upazilaId]);

  const neighborhoods = useMemo(() => {
    if (!value.unionVillageId) return [];
    return pool.filter((l) => l.type === 'neighborhood' && l.parentId === value.unionVillageId);
  }, [pool, value.unionVillageId]);

  const hasSelection = Boolean(
    value.districtId ||
      value.upazilaId ||
      value.unionVillageId ||
      (!hideNeighborhood && value.neighborhoodId)
  );
  const showFourthSlot = Boolean(customFourthField) || !hideNeighborhood;
  const gridColsClass = compact
    ? 'sm:grid-cols-2 gap-2.5'
    : showFourthSlot
      ? 'sm:grid-cols-2 lg:grid-cols-4 gap-3'
      : 'sm:grid-cols-3 gap-3';

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
      <div className={`grid grid-cols-1 ${gridColsClass}`}>
        <SearchableDropdown
          lang={lang}
          label={lang === 'bn' ? '১. জেলা (District)' : '1. District'}
          placeholder={t.selectDistrict}
          items={districts}
          value={value.districtId}
          disabled={disabled}
          loading={loading}
          emptyText={
            activeOnly
              ? lang === 'bn'
                ? 'কোনো সক্রিয় জেলা নেই।'
                : 'No active districts available.'
              : 'No districts created yet.'
          }
          onChange={(districtId) =>
            onChange({ districtId, upazilaId: '', unionVillageId: '', neighborhoodId: '' })
          }
        />

        <SearchableDropdown
          lang={lang}
          label={lang === 'bn' ? '২. উপজেলা (Upazila)' : '2. Upazila'}
          placeholder={t.selectUpazila}
          items={upazilas}
          value={value.upazilaId}
          disabled={disabled || !value.districtId}
          loading={loading}
          emptyText={
            lang === 'bn'
              ? 'এই জেলায় কোনো সক্রিয় উপজেলা নেই।'
              : 'No active upazilas under this district.'
          }
          onChange={(upazilaId) =>
            onChange({
              districtId: value.districtId,
              upazilaId,
              unionVillageId: '',
              neighborhoodId: '',
            })
          }
        />

        <SearchableDropdown
          lang={lang}
          label={lang === 'bn' ? '৩. গ্রাম / ইউনিয়ন' : '3. Village / Union'}
          placeholder={t.selectUnionVillage}
          items={unionVillages}
          value={value.unionVillageId}
          disabled={disabled || !value.upazilaId}
          loading={loading}
          emptyText={
            lang === 'bn'
              ? 'এই উপজেলায় কোনো সক্রিয় গ্রাম/ইউনিয়ন নেই।'
              : 'No active villages/unions under this upazila.'
          }
          onChange={(unionVillageId) =>
            onChange({
              districtId: value.districtId,
              upazilaId: value.upazilaId,
              unionVillageId,
              neighborhoodId: '',
            })
          }
        />

        {customFourthField ? (
          customFourthField
        ) : !hideNeighborhood ? (
          <SearchableDropdown
            lang={lang}
            label={
              neighborhoodLabel ||
              (lang === 'bn' ? '৪. পাড়া / মহল্লা' : '4. Neighborhood / Mohalla')
            }
            placeholder={neighborhoodPlaceholder || t.selectNeighborhood}
            items={neighborhoods}
            value={value.neighborhoodId}
            disabled={disabled || !value.unionVillageId}
            loading={loading}
            emptyText={
              lang === 'bn'
                ? 'কোনো সক্রিয় ঠিকানা নেই।'
                : 'No active locations here.'
            }
            onChange={(neighborhoodId) =>
              onChange({
                districtId: value.districtId,
                upazilaId: value.upazilaId,
                unionVillageId: value.unionVillageId,
                neighborhoodId,
              })
            }
          />
        ) : null}
      </div>

      {showReset && !disabled && hasSelection && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() =>
              onChange({ districtId: '', upazilaId: '', unionVillageId: '', neighborhoodId: '' })
            }
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            {t.clearLocation}
          </button>
        </div>
      )}
    </div>
  );
};
