export interface TechrarCityDef {
  id: number;
  nameAr: string;
  branchNameAr: string;
  aliases: string[];
}

/**
 * Active Techrar operating cities in Zahi Control Tower:
 * - 4: الرياض (Riyadh)
 * - 1: جدة (Jeddah)
 * - 12: مكة المكرمة (Makkah)
 * - 55: المدينة المنورة (Al-Madinah Al-Munawwarah)
 */
export const TECHRAR_CITIES: TechrarCityDef[] = [
  {
    id: 4,
    nameAr: 'الرياض',
    branchNameAr: 'الرياض (فرع التوصيل)',
    aliases: ['الرياض', 'riyadh', '4'],
  },
  {
    id: 1,
    nameAr: 'جدة',
    branchNameAr: 'جده (فرع التوصيل)',
    aliases: ['جدة', 'جده', 'jeddah', 'jedda', '1'],
  },
  {
    id: 12,
    nameAr: 'مكة المكرمة',
    branchNameAr: 'مكة المكرمة (فرع التوصيل)',
    aliases: ['مكة المكرمة', 'مكه المكرمه', 'مكة', 'مكه', 'makkah', 'mecca', '12'],
  },
  {
    id: 55,
    nameAr: 'المدينة المنورة',
    branchNameAr: 'المدينة المنورة (فرع التوصيل)',
    aliases: [
      'المدينة المنورة',
      'المدينه المنوره',
      'المدينة',
      'المدينه',
      'madinah',
      'medina',
      '55',
    ],
  },
];

/** Default Techrar `cities_ids` array: [4, 1, 12, 55] */
export const DEFAULT_TECHRAR_CITY_IDS: number[] = TECHRAR_CITIES.map((c) => c.id);

export const TECHRAR_CITY_ID_TO_NAME_AR: Record<number, string> = Object.fromEntries(
  TECHRAR_CITIES.map((c) => [c.id, c.nameAr])
);

function normalizeCityToken(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .toLowerCase();
}

/**
 * Resolves `cities_ids` dynamically from either an explicit `cities_ids` array or a single `city` string/ID.
 * Falls back to `[4, 1, 12, 55]` for `'ALL'` / `'الكل'` / empty.
 */
export function resolveTechrarCityIdsInput(input: {
  cities_ids?: unknown;
  city?: unknown;
}): number[] {
  if (Array.isArray(input.cities_ids) && input.cities_ids.length > 0) {
    const validIds = Array.from(
      new Set(
        input.cities_ids
          .map((v) => Number(v))
          .filter((n) => Number.isFinite(n) && n > 0)
      )
    );
    if (validIds.length > 0) {
      return validIds;
    }
  }

  const normalized = normalizeCityToken(input.city);
  if (
    !normalized ||
    normalized === 'all' ||
    normalized === 'الكل' ||
    normalized === 'الكل (جميع المدن)' ||
    normalized === 'جميع المدن'
  ) {
    return [...DEFAULT_TECHRAR_CITY_IDS];
  }

  for (const cityDef of TECHRAR_CITIES) {
    if (cityDef.aliases.some((alias) => normalizeCityToken(alias) === normalized)) {
      return [cityDef.id];
    }
  }

  const numericCandidate = Number(normalized);
  if (Number.isFinite(numericCandidate) && numericCandidate > 0) {
    return [numericCandidate];
  }

  return [...DEFAULT_TECHRAR_CITY_IDS];
}

export function isFullTechrarCitiesList(citiesIds: number[]): boolean {
  const unique = Array.from(new Set(citiesIds.map(Number).filter(Number.isFinite)));
  return (
    unique.length === DEFAULT_TECHRAR_CITY_IDS.length &&
    DEFAULT_TECHRAR_CITY_IDS.every((id) => unique.includes(id))
  );
}
