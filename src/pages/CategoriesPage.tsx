import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  Archive,
  ArrowRight,
  Boxes,
  Edit3,
  FolderPlus,
  Package,
  RotateCcw,
  Search,
  Tags,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useToast } from '../contexts/ToastContext';
import { formatDateTime } from '../lib/money';
import { createCategory, updateCategory } from '../services/catalogService';
import type { Category } from '../types/pos';

const CATEGORY_SWATCH =
  'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/70';

export default function CategoriesPage() {
  const { organization, activeBranchId, hasPermission } = useAuth();
  const { categories, products, branchInventory } = useData();
  const { notify } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'archived'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const canCreate = hasPermission('products.create');
  const canEdit = hasPermission('products.edit');

  const branchStockByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const inv of branchInventory) {
      if (inv.branchId === activeBranchId) {
        map.set(inv.productId, inv.quantityAvailable);
      }
    }
    return map;
  }, [branchInventory, activeBranchId]);

  const categoryStats = useMemo(() => {
    const map = new Map<string, { totalProducts: number; activeProducts: number; stockUnits: number }>();
    for (const p of products) {
      const key = p.categoryId || '__uncategorized__';
      const entry = map.get(key) || { totalProducts: 0, activeProducts: 0, stockUnits: 0 };
      entry.totalProducts += 1;
      if (p.status === 'active') entry.activeProducts += 1;
      entry.stockUnits += branchStockByProduct.get(p.productId) || 0;
      map.set(key, entry);
    }
    return map;
  }, [products, branchStockByProduct]);

  const uncategorizedCount = categoryStats.get('__uncategorized__')?.totalProducts || 0;

  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categories
      .filter((c) => {
        if (statusFilter !== 'all' && c.status !== statusFilter) return false;
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          (c.description && c.description.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [categories, statusFilter, search]);

  const summary = useMemo(() => {
    const activeCount = categories.filter((c) => c.status === 'active').length;
    const archivedCount = categories.length - activeCount;
    const categorizedProducts = products.filter((p) => Boolean(p.categoryId)).length;
    return {
      total: categories.length,
      activeCount,
      archivedCount,
      categorizedProducts,
    };
  }, [categories, products]);

  const openCreateModal = () => {
    setEditingCategory(null);
    setName('');
    setDescription('');
    setModalOpen(true);
  };

  const openEditModal = (c: Category) => {
    setEditingCategory(c);
    setName(c.name);
    setDescription(c.description || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organization || !name.trim()) return;
    setSaving(true);
    try {
      if (editingCategory) {
        await updateCategory(editingCategory.categoryId, organization.organizationId, {
          name: name.trim(),
          description: description.trim(),
        });
        notify('success', 'Category Updated', `"${name.trim()}" saved.`);
      } else {
        await createCategory(organization.organizationId, {
          name: name.trim(),
          description: description.trim() || undefined,
        });
        notify('success', 'Category Created', `"${name.trim()}" is now available in catalog & POS.`);
      }
      setModalOpen(false);
    } catch (err) {
      notify(
        'error',
        'Save Failed',
        err instanceof Error ? err.message : 'Unable to save category.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (c: Category) => {
    if (!organization) return;
    const nextStatus = c.status === 'active' ? 'archived' : 'active';
    try {
      await updateCategory(c.categoryId, organization.organizationId, { status: nextStatus });
      notify('info', 'Category Status Updated', `"${c.name}" marked ${nextStatus}.`);
    } catch (err) {
      notify(
        'error',
        'Update Failed',
        err instanceof Error ? err.message : 'Unable to update category status.'
      );
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 font-display">
            Product Categories
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Organize your product catalog for rapid POS terminal filtering and branch stock visibility.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Link
            to="/products"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/60 whitespace-nowrap"
          >
            <Package className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            View Products
          </Link>
          {canCreate && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 whitespace-nowrap"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              New Category
            </button>
          )}
        </div>
      </div>

      {/* Summary Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-3.5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-medium">Total Categories</span>
            <Tags className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="text-xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums mt-1">
            {summary.total}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {summary.activeCount} active · {summary.archivedCount} archived
          </p>
        </div>

        <div className="p-3.5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-medium">Categorized SKUs</span>
            <Package className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
          </div>
          <p className="text-xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums mt-1">
            {summary.categorizedProducts}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {uncategorizedCount} uncategorized product(s)
          </p>
        </div>

        <div className="p-3.5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-medium">Active in POS Tabs</span>
            <Boxes className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
          </div>
          <p className="text-xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums mt-1">
            {summary.activeCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Visible in terminal filter bar
          </p>
        </div>

        <div className="p-3.5">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-medium">Catalog Coverage</span>
            <Tags className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
          </div>
          <p className="text-xl font-bold text-slate-900 dark:text-slate-100 font-mono tabular-nums mt-1">
            {products.length > 0
              ? `${Math.round((summary.categorizedProducts / products.length) * 100)}%`
              : '0%'}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {products.length} total catalog items
          </p>
        </div>
      </div>

      {/* Search & Underline Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-2">
        <div className="flex items-center gap-1">
          {(['all', 'active', 'archived'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 text-xs font-semibold border-b-2 -mb-2.5 transition-colors capitalize whitespace-nowrap shrink-0 ${
                statusFilter === tab
                  ? 'border-indigo-600 text-indigo-700 dark:border-indigo-400 dark:text-indigo-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab === 'all' ? 'All Categories' : tab}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search categories..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
          />
        </div>
      </div>

      {/* Category Cards Grid */}
      {filteredCategories.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-10 text-center space-y-3">
          <div className="w-11 h-11 rounded-lg bg-violet-50 dark:bg-violet-950/50 text-violet-600 dark:text-violet-400 flex items-center justify-center mx-auto">
            <Tags className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {categories.length === 0 ? 'No Product Categories Yet' : 'No Matching Categories'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
              {categories.length === 0
                ? 'Create categories to group products on the POS terminal and track branch inventory cleanly.'
                : 'Try adjusting your search query or status filter.'}
            </p>
          </div>
          {categories.length === 0 && canCreate && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              Create First Category
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filteredCategories.map((c, idx) => {
            const stats = categoryStats.get(c.categoryId) || {
              totalProducts: 0,
              activeProducts: 0,
              stockUnits: 0,
            };
            return (
              <motion.div
                key={c.categoryId}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: Math.min(idx * 0.025, 0.2) }}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-col justify-between gap-3 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                          c.status === 'active'
                            ? CATEGORY_SWATCH
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <Tags className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">{c.name}</h3>
                        <p
                          className={`text-[11px] font-medium capitalize ${
                            c.status === 'active'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {c.status} · Updated {formatDateTime(c.updatedAt)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Edit category"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleStatus(c)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title={c.status === 'active' ? 'Archive category' : 'Restore category'}
                          >
                            {c.status === 'active' ? (
                              <Archive className="w-3.5 h-3.5" />
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-3 line-clamp-2 min-h-[2rem]">
                    {c.description || 'No description provided.'}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-3 text-slate-600 dark:text-slate-400 tabular-nums">
                    <span>
                      <strong className="font-mono text-slate-900 dark:text-slate-100">{stats.activeProducts}</strong> active SKUs
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      <strong className="font-mono text-slate-900 dark:text-slate-100">{stats.stockUnits}</strong> branch units
                    </span>
                  </div>
                  <Link
                    to={`/products?category=${encodeURIComponent(c.categoryId)}`}
                    className="inline-flex items-center gap-1 font-semibold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
                  >
                    Products
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Category Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-slate-950/75 p-4">
          <form
            onSubmit={(e) => void handleSave(e)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {editingCategory ? 'Edit Category' : 'New Product Category'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Category Name *
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Beverages, Electronics, Snacks"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Description
              </label>
              <textarea
                rows={3}
                maxLength={300}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional note on products grouped in this category..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-indigo-600 dark:focus:border-indigo-400"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50"
              >
                {saving ? 'Saving...' : editingCategory ? 'Save Changes' : 'Create Category'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
