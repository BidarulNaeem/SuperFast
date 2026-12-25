import React, { useMemo, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  DeliveryPersonnel,
  LocationNode,
  LocationType,
  Order,
  Shop,
} from '../../types';
import { adminDb as db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  LOCATION_TYPE_LABELS,
  PARENT_TYPE_BY_CHILD,
  slugifyLocationId,
} from '../../lib/locations';
import { useToast } from '../Toast';

interface LocationManagementSectionProps {
  locations: LocationNode[];
  shops: Shop[];
  riders: DeliveryPersonnel[];
  orders: Order[];
  onAudit: (action: string, targetPath: string, details: string) => Promise<void>;
}

const LOCATION_TYPE_ORDER: LocationType[] = [
  'country',
  'division',
  'district',
  'upazila',
  'union_village',
  'neighborhood',
];

export const LocationManagementSection: React.FC<LocationManagementSectionProps> = ({
  locations,
  shops,
  riders,
  orders,
  onAudit,
}) => {
  const { notify } = useToast();

  const [filterType, setFilterType] = useState<'all' | LocationType>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [locType, setLocType] = useState<LocationType>('neighborhood');
  const [parentId, setParentId] = useState('');
  const [customId, setCustomId] = useState('');
  const [name, setName] = useState('');
  const [nameBn, setNameBn] = useState('');
  const [saving, setSaving] = useState(false);

  const locationMap = useMemo(
    () => new Map(locations.map((l) => [l.locationId, l])),
    [locations]
  );

  const expectedParentType = PARENT_TYPE_BY_CHILD[locType];

  const parentOptions = useMemo(() => {
    if (!expectedParentType) return [];
    return locations
      .filter((l) => l.type === expectedParentType)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [locations, expectedParentType]);

  // Usage counts for safe-delete and operational visibility
  const statsByLocation = useMemo(() => {
    const childCounts: Record<string, number> = {};
    const shopCounts: Record<string, number> = {};
    const riderCounts: Record<string, number> = {};
    const orderCounts: Record<string, number> = {};

    for (const loc of locations) {
      if (loc.parentId) {
        childCounts[loc.parentId] = (childCounts[loc.parentId] || 0) + 1;
      }
    }

    for (const s of shops) {
      const ids = new Set(
        [s.countryId, s.divisionId, s.districtId, s.upazilaId, s.unionVillageId, s.neighborhoodId, s.locationId].filter(
          (v): v is string => Boolean(v)
        )
      );
      ids.forEach((id) => {
        shopCounts[id] = (shopCounts[id] || 0) + 1;
      });
    }

    for (const r of riders) {
      const ids = new Set([r.locationId, ...(r.assignedLocationIds || [])].filter(Boolean));
      ids.forEach((id) => {
        riderCounts[id] = (riderCounts[id] || 0) + 1;
      });
    }

    for (const o of orders) {
      const ids = new Set(
        [o.districtId, o.upazilaId, o.unionVillageId, o.neighborhoodId, o.locationId].filter(Boolean)
      );
      ids.forEach((id) => {
        orderCounts[id] = (orderCounts[id] || 0) + 1;
      });
    }

    return { childCounts, shopCounts, riderCounts, orderCounts };
  }, [locations, shops, riders, orders]);

  const buildBreadcrumb = (node: LocationNode): string => {
    const parts: string[] = [];
    let current: LocationNode | undefined = node;
    let guard = 0;
    while (current && guard < 8) {
      parts.unshift(current.name);
      current = current.parentId ? locationMap.get(current.parentId) : undefined;
      guard += 1;
    }
    return parts.join(' → ');
  };

  const resetForm = () => {
    setEditingId(null);
    setCustomId('');
    setName('');
    setNameBn('');
    setParentId('');
  };

  const handleStartEdit = (node: LocationNode) => {
    setEditingId(node.locationId);
    setLocType(node.type);
    setParentId(node.parentId || '');
    setCustomId(node.locationId);
    setName(node.name);
    setNameBn(node.nameBn || '');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      notify('Location name must be at least 2 characters.', 'error');
      return;
    }

    let resolvedParent: LocationNode | undefined;
    if (expectedParentType) {
      resolvedParent = parentId ? locationMap.get(parentId) : undefined;
      if (!resolvedParent || resolvedParent.type !== expectedParentType) {
        notify(`Select a valid parent ${LOCATION_TYPE_LABELS[expectedParentType].en}.`, 'error');
        return;
      }
    }

    const generatedBase = resolvedParent
      ? `${resolvedParent.locationId}-${slugifyLocationId(trimmedName)}`
      : slugifyLocationId(trimmedName);
    const locationId = editingId || slugifyLocationId(customId || generatedBase);

    if (!locationId) {
      notify('Enter a valid location ID (letters, numbers, hyphens, underscores).', 'error');
      return;
    }

    if (!editingId && locationMap.has(locationId)) {
      notify(`A location with ID "${locationId}" already exists. Edit it instead or choose a unique ID.`, 'error');
      return;
    }

    const existing = editingId ? locationMap.get(editingId) : undefined;
    const ancestorFields: Partial<LocationNode> = {};
    if (resolvedParent) {
      if (resolvedParent.type === 'country') {
        ancestorFields.countryId = resolvedParent.locationId;
      } else if (resolvedParent.type === 'division') {
        ancestorFields.countryId = resolvedParent.countryId || resolvedParent.parentId || undefined;
        ancestorFields.divisionId = resolvedParent.locationId;
      } else if (resolvedParent.type === 'district') {
        ancestorFields.countryId = resolvedParent.countryId;
        ancestorFields.divisionId = resolvedParent.divisionId || resolvedParent.parentId || undefined;
        ancestorFields.districtId = resolvedParent.locationId;
      } else if (resolvedParent.type === 'upazila') {
        ancestorFields.countryId = resolvedParent.countryId;
        ancestorFields.divisionId = resolvedParent.divisionId;
        ancestorFields.districtId = resolvedParent.districtId || resolvedParent.parentId || undefined;
        ancestorFields.upazilaId = resolvedParent.locationId;
      } else if (resolvedParent.type === 'union_village') {
        ancestorFields.countryId = resolvedParent.countryId;
        ancestorFields.divisionId = resolvedParent.divisionId;
        ancestorFields.districtId = resolvedParent.districtId;
        ancestorFields.upazilaId = resolvedParent.upazilaId || resolvedParent.parentId || undefined;
        ancestorFields.unionVillageId = resolvedParent.locationId;
      }
    }

    const payload: Record<string, unknown> = {
      locationId,
      name: trimmedName.slice(0, 120),
      nameBn: (nameBn.trim() || trimmedName).slice(0, 120),
      type: locType,
      parentId: expectedParentType ? resolvedParent!.locationId : null,
      // New locations ALWAYS start INACTIVE until Admin explicitly activates them
      isActive: existing ? existing.isActive : false,
      updatedAt: serverTimestamp(),
      ...(existing ? {} : { createdAt: serverTimestamp() }),
    };

    Object.entries(ancestorFields).forEach(([k, v]) => {
      if (typeof v === 'string' && v.length > 0) {
        payload[k] = v;
      }
    });

    setSaving(true);
    try {
      await setDoc(doc(db, 'locations', locationId), payload, { merge: Boolean(existing) });
      await onAudit(
        existing ? 'edit_location' : 'create_location',
        `locations/${locationId}`,
        `${LOCATION_TYPE_LABELS[locType].en}: ${trimmedName} (active=${existing ? existing.isActive : false})`
      );
      notify(
        existing
          ? `Updated "${trimmedName}".`
          : `Created "${trimmedName}" as INACTIVE. Activate it when ready.`,
        'success'
      );
      resetForm();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `locations/${locationId}`);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (node: LocationNode) => {
    const nextActive = !node.isActive;
    if (nextActive && node.parentId) {
      const parent = locationMap.get(node.parentId);
      if (parent && !parent.isActive) {
        notify(
          `Warning: parent "${parent.name}" is still inactive. Activate it too so customers can select "${node.name}".`,
          'info'
        );
      }
    }
    try {
      await updateDoc(doc(db, 'locations', node.locationId), {
        isActive: nextActive,
        updatedAt: serverTimestamp(),
      });
      await onAudit(
        nextActive ? 'activate_location' : 'deactivate_location',
        `locations/${node.locationId}`,
        `${node.name} set isActive=${nextActive}`
      );
      notify(
        `${node.name} → ${nextActive ? 'ACTIVE' : 'INACTIVE'} (সাথে সাথে আপডেট হয়েছে)।`,
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `locations/${node.locationId}`);
    }
  };

  const handleSafeDelete = async (node: LocationNode) => {
    const childCount = statsByLocation.childCounts[node.locationId] || 0;
    const shopCount = statsByLocation.shopCounts[node.locationId] || 0;
    const riderCount = statsByLocation.riderCounts[node.locationId] || 0;
    const orderCount = statsByLocation.orderCounts[node.locationId] || 0;

    if (childCount > 0 || shopCount > 0 || riderCount > 0 || orderCount > 0) {
      const blockers: string[] = [];
      if (childCount > 0) blockers.push(`${childCount} child location(s)`);
      if (shopCount > 0) blockers.push(`${shopCount} shop(s)`);
      if (riderCount > 0) blockers.push(`${riderCount} rider(s)`);
      if (orderCount > 0) blockers.push(`${orderCount} order(s)`);
      notify(
        `Cannot delete "${node.name}" because it is referenced by ${blockers.join(', ')}. Deactivate it instead.`,
        'error'
      );
      return;
    }

    try {
      await deleteDoc(doc(db, 'locations', node.locationId));
      await onAudit('delete_location', `locations/${node.locationId}`, `Safely deleted unreferenced ${node.type} ${node.name}`);
      if (editingId === node.locationId) resetForm();
      notify(`Deleted "${node.name}".`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `locations/${node.locationId}`);
    }
  };

  const filteredLocations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return locations
      .filter((l) => (filterType === 'all' ? true : l.type === filterType))
      .filter((l) => {
        if (!q) return true;
        return (
          l.name.toLowerCase().includes(q) ||
          (l.nameBn || '').toLowerCase().includes(q) ||
          l.locationId.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const orderDiff = LOCATION_TYPE_ORDER.indexOf(a.type) - LOCATION_TYPE_ORDER.indexOf(b.type);
        if (orderDiff !== 0) return orderDiff;
        return a.name.localeCompare(b.name);
      });
  }, [locations, filterType, searchQuery]);

  const countsByType = useMemo(() => {
    const counts: Record<string, number> = { all: locations.length };
    LOCATION_TYPE_ORDER.forEach((t) => {
      counts[t] = locations.filter((l) => l.type === t).length;
    });
    return counts;
  }, [locations]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Manual Location Management</h1>
        <p className="text-sm text-slate-600 mt-1">
          Country → Division → District → Upazila → Village/Union → Neighborhood/Mohalla. All new locations start inactive and must be explicitly activated by Admin.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <form
          onSubmit={handleSave}
          className="xl:col-span-4 border border-slate-200 rounded-xl p-5 bg-white space-y-3 h-fit"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              {editingId ? <Pencil className="w-4 h-4 text-emerald-700" /> : <Plus className="w-4 h-4 text-emerald-700" />}
              {editingId ? `Edit ${editingId}` : 'Create Location'}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs text-slate-600 hover:underline cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Location Level</label>
            <select
              disabled={Boolean(editingId)}
              value={locType}
              onChange={(e) => {
                setLocType(e.target.value as LocationType);
                setParentId('');
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
            >
              {LOCATION_TYPE_ORDER.map((type) => (
                <option key={type} value={type}>
                  {LOCATION_TYPE_LABELS[type].en} ({LOCATION_TYPE_LABELS[type].bn})
                </option>
              ))}
            </select>
          </div>

          {expectedParentType && (
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Parent {LOCATION_TYPE_LABELS[expectedParentType].en}
              </label>
              <select
                required
                disabled={Boolean(editingId)}
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
              >
                <option value="">
                  Select parent {LOCATION_TYPE_LABELS[expectedParentType].en}
                </option>
                {parentOptions.map((p) => (
                  <option key={p.locationId} value={p.locationId}>
                    {p.name} ({p.nameBn}){!p.isActive ? ' [Inactive]' : ''}
                  </option>
                ))}
              </select>
              {parentOptions.length === 0 && (
                <p className="text-[11px] text-amber-700 mt-1">
                  Create a {LOCATION_TYPE_LABELS[expectedParentType].en} first.
                </p>
              )}
            </div>
          )}

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Name (English)</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Matidali Bazar"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Name (বাংলা)</label>
            <input
              value={nameBn}
              onChange={(e) => setNameBn(e.target.value)}
              placeholder="যেমন: মাটিডালী বাজার"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Unique ID {editingId ? '(locked)' : '(optional — auto-generated if empty)'}
            </label>
            <input
              disabled={Boolean(editingId)}
              value={customId}
              onChange={(e) => setCustomId(e.target.value)}
              placeholder="e.g. bogura-sadar-matidali-main"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg disabled:bg-slate-100"
            />
          </div>

          <button
            type="submit"
            disabled={saving || (Boolean(expectedParentType) && !editingId && parentOptions.length === 0)}
            className="w-full py-2.5 bg-emerald-700 text-white text-sm font-semibold rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving...' : editingId ? 'Update Location' : 'Save Draft Location (Inactive)'}
          </button>
        </form>

        <div className="xl:col-span-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setFilterType('all')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer ${
                  filterType === 'all'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                All ({countsByType.all})
              </button>
              {LOCATION_TYPE_ORDER.map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setFilterType(type)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer ${
                    filterType === type
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {LOCATION_TYPE_LABELS[type].en} ({countsByType[type] || 0})
                </button>
              ))}
            </div>

            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name or ID..."
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white w-48"
            />
          </div>

          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white overflow-hidden">
            {filteredLocations.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                <MapPin className="w-6 h-6 mx-auto mb-2 text-slate-300" />
                No locations found. Use the form on the left or click &quot;Create Bogura / Matidali Draft Hierarchy&quot; in the sidebar.
              </div>
            ) : (
              filteredLocations.map((node) => {
                const shopCount = statsByLocation.shopCounts[node.locationId] || 0;
                const riderCount = statsByLocation.riderCounts[node.locationId] || 0;
                const childCount = statsByLocation.childCounts[node.locationId] || 0;
                const orderCount = statsByLocation.orderCounts[node.locationId] || 0;
                const isReferenced = childCount > 0 || shopCount > 0 || riderCount > 0 || orderCount > 0;

                return (
                  <div
                    key={node.locationId}
                    className="p-4 flex flex-wrap items-center justify-between gap-4 text-sm"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">
                          {node.name} {node.nameBn && node.nameBn !== node.name ? `(${node.nameBn})` : ''}
                        </span>
                        <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {LOCATION_TYPE_LABELS[node.type].en}
                        </span>
                        <span
                          className={`text-[11px] font-medium px-1.5 py-0.5 rounded ${
                            node.isActive
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {node.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 truncate">{buildBreadcrumb(node)}</p>
                      <p className="text-[11px] font-mono text-slate-500">
                        ID: {node.locationId} · {childCount} children · {shopCount} shops · {riderCount} riders · {orderCount} orders
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleStartEdit(node)}
                        className="text-xs font-medium text-slate-700 hover:underline cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(node)}
                        className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                      >
                        {node.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSafeDelete(node)}
                        title={
                          isReferenced
                            ? 'Referenced by children, shops, riders, or orders — deactivate instead'
                            : 'Delete unreferenced location'
                        }
                        className={`inline-flex items-center gap-1 text-xs font-medium cursor-pointer ${
                          isReferenced
                            ? 'text-slate-400 hover:text-slate-600'
                            : 'text-red-600 hover:text-red-800'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
