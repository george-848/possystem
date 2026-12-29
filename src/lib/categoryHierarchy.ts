import type { Category } from '../types/pos';

export interface OrderedCategoryOption {
  category: Category;
  depth: 0 | 1;
  label: string;
  parentName?: string;
}

/**
 * Returns a lookup map keyed by categoryId.
 */
export function buildCategoryMap(categories: Category[]): Map<string, Category> {
  const map = new Map<string, Category>();
  for (const c of categories) {
    map.set(c.categoryId, c);
  }
  return map;
}

/**
 * Resolves the immediate valid parent category ID if this category is a child.
 * Guards against dangling parent references and accidental self-references.
 */
export function getEffectiveParentId(
  category: Category,
  byId: Map<string, Category>
): string | null {
  const pid = category.parentCategoryId?.trim();
  if (!pid || pid === category.categoryId) return null;
  const parent = byId.get(pid);
  if (!parent) return null;
  // Enforce a 2-level tree: only treat links to a top-level parent as nested.
  if (parent.parentCategoryId && parent.parentCategoryId !== parent.categoryId && byId.has(parent.parentCategoryId)) {
    return null;
  }
  return pid;
}

/**
 * Formats a category label as "Parent › Subcategory" for nested categories.
 */
export function getCategoryDisplayLabel(
  categoryId: string | undefined,
  categoriesOrMap: Category[] | Map<string, Category>
): string {
  if (!categoryId) return 'Uncategorized';
  const byId =
    categoriesOrMap instanceof Map ? categoriesOrMap : buildCategoryMap(categoriesOrMap);
  const cat = byId.get(categoryId);
  if (!cat) return 'Uncategorized';
  const parentId = getEffectiveParentId(cat, byId);
  if (!parentId) return cat.name;
  const parent = byId.get(parentId);
  return parent ? `${parent.name} › ${cat.name}` : cat.name;
}

/**
 * Builds a categoryId -> display path map ("Parent › Subcategory").
 */
export function buildCategoryLabelMap(categories: Category[]): Map<string, string> {
  const byId = buildCategoryMap(categories);
  const labels = new Map<string, string>();
  for (const c of categories) {
    labels.set(c.categoryId, getCategoryDisplayLabel(c.categoryId, byId));
  }
  return labels;
}

/**
 * Returns top-level categories sorted alphabetically.
 */
export function getTopLevelCategories(categories: Category[]): Category[] {
  const byId = buildCategoryMap(categories);
  return categories
    .filter((c) => getEffectiveParentId(c, byId) === null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Returns direct subcategories of a given parent category, sorted alphabetically.
 */
export function getSubcategories(
  categories: Category[],
  parentCategoryId: string
): Category[] {
  const byId = buildCategoryMap(categories);
  return categories
    .filter((c) => getEffectiveParentId(c, byId) === parentCategoryId)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Returns a Set containing `categoryId` plus all direct subcategories underneath it.
 */
export function getCategoryFilterIds(
  categoryId: string,
  categories: Category[]
): Set<string> {
  const ids = new Set<string>([categoryId]);
  const byId = buildCategoryMap(categories);
  for (const c of categories) {
    if (getEffectiveParentId(c, byId) === categoryId) {
      ids.add(c.categoryId);
    }
  }
  return ids;
}

/**
 * Produces an ordered flat list (parent followed by its subcategories) for
 * `<select>` dropdowns and report filters.
 */
export function getOrderedCategoryOptions(
  categories: Category[],
  options?: { activeOnly?: boolean }
): OrderedCategoryOption[] {
  const pool = options?.activeOnly
    ? categories.filter((c) => c.status === 'active')
    : categories;
  const byId = buildCategoryMap(pool);
  const childrenByParent = new Map<string, Category[]>();
  const roots: Category[] = [];

  for (const c of pool) {
    const pid = getEffectiveParentId(c, byId);
    if (pid) {
      const list = childrenByParent.get(pid) || [];
      list.push(c);
      childrenByParent.set(pid, list);
    } else {
      roots.push(c);
    }
  }

  roots.sort((a, b) => a.name.localeCompare(b.name));
  const result: OrderedCategoryOption[] = [];

  for (const root of roots) {
    result.push({ category: root, depth: 0, label: root.name });
    const kids = (childrenByParent.get(root.categoryId) || []).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    for (const child of kids) {
      result.push({
        category: child,
        depth: 1,
        label: `${root.name} › ${child.name}`,
        parentName: root.name,
      });
    }
  }

  return result;
}

/**
 * Validates assigning `parentCategoryId` to a category, enforcing:
 * - No self-parenting
 * - Maximum 2 levels (parent cannot itself be a subcategory)
 * - A category that already has subcategories cannot be nested under another parent
 */
export function validateParentCategoryAssignment(params: {
  categoryId?: string;
  parentCategoryId?: string;
  categories: Category[];
}): { valid: true } | { valid: false; error: string } {
  const { categoryId, parentCategoryId, categories } = params;
  const trimmedParentId = parentCategoryId?.trim();
  if (!trimmedParentId) return { valid: true };

  if (categoryId && trimmedParentId === categoryId) {
    return { valid: false, error: 'A category cannot be its own parent.' };
  }

  const byId = buildCategoryMap(categories);
  const parent = byId.get(trimmedParentId);
  if (!parent) {
    return { valid: false, error: 'Selected parent category does not exist.' };
  }

  if (getEffectiveParentId(parent, byId) !== null) {
    return {
      valid: false,
      error: 'Categories support up to 2 levels (Category › Subcategory). Pick a top-level parent.',
    };
  }

  if (categoryId) {
    const hasChildren = categories.some((c) => c.parentCategoryId === categoryId);
    if (hasChildren) {
      return {
        valid: false,
        error: 'Move or remove this category’s subcategories before placing it under another parent.',
      };
    }
  }

  return { valid: true };
}
