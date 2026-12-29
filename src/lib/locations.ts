import { AppLang, LocationNode, LocationType, SelectedLocationChain } from '../types';

export const LOCATION_TYPE_LABELS: Record<LocationType, { en: string; bn: string }> = {
  country: { en: 'Country', bn: 'দেশ' },
  division: { en: 'Division', bn: 'বিভাগ' },
  district: { en: 'District', bn: 'জেলা' },
  upazila: { en: 'Upazila', bn: 'উপজেলা' },
  union_village: { en: 'Village / Union', bn: 'গ্রাম / ইউনিয়ন' },
  neighborhood: { en: 'Neighborhood / Mohalla', bn: 'পাড়া / মহল্লা' },
};

export const PARENT_TYPE_BY_CHILD: Record<LocationType, LocationType | null> = {
  country: null,
  division: 'country',
  district: 'division',
  upazila: 'district',
  union_village: 'upazila',
  neighborhood: 'union_village',
};

export function formatLocationName(node: LocationNode | undefined, lang: AppLang): string {
  if (!node) return '';
  if (lang === 'bn') {
    return node.nameBn && node.nameBn !== node.name ? `${node.nameBn} (${node.name})` : node.name;
  }
  return node.nameBn && node.nameBn !== node.name ? `${node.name} (${node.nameBn})` : node.name;
}

export function getLocationLabel(
  chain: SelectedLocationChain | null | undefined,
  locations: LocationNode[],
  lang: AppLang = 'en'
): string {
  if (!chain) return '';
  const map = new Map(locations.map((l) => [l.locationId, l]));
  const parts = [
    map.get(chain.neighborhoodId),
    map.get(chain.unionVillageId),
    map.get(chain.upazilaId),
    map.get(chain.districtId),
  ]
    .filter((n): n is LocationNode => Boolean(n))
    .map((n) => (lang === 'bn' ? n.nameBn || n.name : n.name));
  return parts.join(', ');
}

export function resolveLocationChain(
  chain: SelectedLocationChain,
  locations: LocationNode[]
): { nodes: LocationNode[]; valid: boolean; reason?: string } {
  const map = new Map(locations.map((l) => [l.locationId, l]));
  const district = map.get(chain.districtId);
  const upazila = map.get(chain.upazilaId);
  const unionVillage = map.get(chain.unionVillageId);
  const neighborhood = map.get(chain.neighborhoodId);

  if (!district || !upazila || !unionVillage || !neighborhood) {
    return { nodes: [], valid: false, reason: 'Please select District, Upazila, Village/Union, and Neighborhood/Mohalla.' };
  }
  if (!district.isActive || !upazila.isActive || !unionVillage.isActive || !neighborhood.isActive) {
    return { nodes: [], valid: false, reason: 'One or more selected locations have been deactivated by the Admin.' };
  }
  if (
    upazila.parentId !== district.locationId ||
    unionVillage.parentId !== upazila.locationId ||
    neighborhood.parentId !== unionVillage.locationId
  ) {
    return { nodes: [], valid: false, reason: 'Invalid parent-child location hierarchy selected.' };
  }
  return { nodes: [district, upazila, unionVillage, neighborhood], valid: true };
}

export function resolveUnionLocationChain(
  chain: SelectedLocationChain,
  locations: LocationNode[]
): { nodes: LocationNode[]; valid: boolean; reason?: string } {
  const map = new Map(locations.map((l) => [l.locationId, l]));
  const district = map.get(chain.districtId);
  const upazila = map.get(chain.upazilaId);
  const unionVillage = map.get(chain.unionVillageId);

  if (!district || !upazila || !unionVillage) {
    return {
      nodes: [],
      valid: false,
      reason: 'Please select District, Upazila, and Village/Union.',
    };
  }
  if (!district.isActive || !upazila.isActive || !unionVillage.isActive) {
    return {
      nodes: [],
      valid: false,
      reason: 'One or more selected locations have been deactivated by the Admin.',
    };
  }
  if (
    upazila.parentId !== district.locationId ||
    unionVillage.parentId !== upazila.locationId
  ) {
    return {
      nodes: [],
      valid: false,
      reason: 'Invalid parent-child location hierarchy selected.',
    };
  }
  return { nodes: [district, upazila, unionVillage], valid: true };
}

export function slugifyLocationId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}
