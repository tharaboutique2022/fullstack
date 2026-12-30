import { useState } from 'react';
import { ExportButton } from '@/components/ExportButton';
import { Link } from 'react-router-dom';
import type { Product } from '@ecomm/shared/api.types';
import {
  useProductCategories,
  useProductMutations,
  useProducts,
} from '@/hooks/useCatalog';
import { QueryState } from '@/components/QueryState';
import { Modal } from '@/components/Modal';
import { Pagination } from '@/components/Pagination';
import {
  ProductForm,
  emptyProductForm,
  formValuesToProductInput,
  productToFormValues,
  type ProductFormValues,
} from '@/components/forms/ProductForm';
import { getErrorMessage } from '@/lib/apiClient';

type ProductModal = { mode: 'create' } | { mode: 'edit'; product: Product };

export function ProductsPage() {
  const categoriesQuery = useProductCategories();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const productsQuery = useProducts({ page, search: search.trim() || undefined });
  const productMutations = useProductMutations();

  const [productModal, setProductModal] = useState<ProductModal | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [productForm, setProductForm] = useState<ProductFormValues>(emptyProductForm);

  const categories = categoriesQuery.data ?? [];
  const hasProductGroups = categories.some((category) => category.kind === 'leaf');

  /** An error from the last save must not show on the next form. */
  function clearSaveErrors() {
    productMutations.create.reset();
    productMutations.update.reset();
  }

  function openCreateProduct() {
    clearSaveErrors();
    const firstLeafId = categories.find((category) => category.kind === 'leaf')?.id ?? '';
    setProductForm({ ...emptyProductForm, categoryId: firstLeafId });
    setProductModal({ mode: 'create' });
  }

  function openEditProduct(product: Product) {
    clearSaveErrors();
    setProductForm(productToFormValues(product));
    setProductModal({ mode: 'edit', product });
  }

  async function handleProductSubmit() {
    const body = formValuesToProductInput(productForm);
    if (productModal?.mode === 'edit') {
      await productMutations.update.mutateAsync({ id: productModal.product.id, body });
    } else {
      await productMutations.create.mutateAsync(body);
    }
    setProductModal(null);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    await productMutations.remove.mutateAsync(deleteTarget.id);
    setDeleteTarget(null);
  }

  const productMutationError = productMutations.create.error ?? productMutations.update.error;
  const deleteError = productMutations.remove.error;

  return (
    <>
      <div className="topbar">
        <div>
          <h2>Products</h2>
          <p className="muted">Add and manage items customers can buy.</p>
        </div>
        <ExportButton kind="products" />
        <Link to="/product-categories" className="btn btn-secondary">
          Manage categories →
        </Link>
      </div>

      <QueryState
        isLoading={
          (categoriesQuery.isPending && !categoriesQuery.data) ||
          (productsQuery.isPending && !productsQuery.data)
        }
        isError={categoriesQuery.isError || productsQuery.isError}
        error={categoriesQuery.error ?? productsQuery.error}
      >
        <div className="card section-card">
          <div className="section-header">
            <h3>All products</h3>
            <input
              className="filter-select"
              type="search"
              placeholder="Search products…"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              onClick={openCreateProduct}
              disabled={!hasProductGroups}
            >
              + Add product
            </button>
          </div>

          {!hasProductGroups ? (
            <div className="category-manager-empty">
              <p>Set up categories before adding products.</p>
              <Link to="/product-categories" className="btn btn-primary">
                Open product categories
              </Link>
            </div>
          ) : (
            <QueryState
              isLoading={false}
              isError={false}
              isEmpty={!productsQuery.data?.items.length}
              emptyMessage={search.trim() ? 'No products match your search.' : 'No products yet. Click Add product to create one.'}
            >
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Brand</th>
                    <th>Category</th>
                    <th>Price</th>
                    <th>Stock</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {productsQuery.data?.items.map((product) => (
                    <tr key={product.id}>
                      <td>{product.name}</td>
                      <td>{product.brand ?? '-'}</td>
                      <td>{product.category?.name ?? '-'}</td>
                      <td>
                        {product.hasVariants ? (
                          <>
                            From ₹{product.priceFrom}
                            <div className="muted" style={{ fontSize: '0.85rem' }}>
                              {product.variants?.length ?? 0} variants
                            </div>
                          </>
                        ) : (
                          <>₹{product.price}</>
                        )}
                      </td>
                      <td>
                        {product.hasVariants ? (
                          <>
                            {product.variants?.filter((v) => v.stockQuantity > 0).length ?? 0} of{' '}
                            {product.variants?.length ?? 0} in stock
                            {product.variants?.some((v) => v.stockQuantity > 0 && v.stockQuantity <= v.lowStockThreshold) ? (
                              <div style={{ color: '#b45309', fontWeight: 600, fontSize: '0.85rem' }}>Low stock</div>
                            ) : null}
                          </>
                        ) : product.stockQuantity <= 0 ? (
                          <span style={{ color: '#b91c1c', fontWeight: 600 }}>Out of stock</span>
                        ) : (
                          <span
                            style={
                              product.stockQuantity <= product.lowStockThreshold
                                ? { color: '#b45309', fontWeight: 600 }
                                : undefined
                            }
                          >
                            {product.stockQuantity} in stock
                            {product.stockQuantity <= product.lowStockThreshold ? ' (low)' : ''}
                          </span>
                        )}
                      </td>
                      <td>
                        <span className={`status-pill ${product.isActive ? 'active' : 'inactive'}`}>
                          {product.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="table-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openEditProduct(product)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => setDeleteTarget(product)}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination
                page={productsQuery.data?.pagination.page ?? page}
                totalPages={productsQuery.data?.pagination.totalPages ?? 1}
                onPage={setPage}
              />
            </QueryState>
          )}
        </div>
      </QueryState>

      <Modal
        open={!!productModal}
        title={productModal?.mode === 'edit' ? 'Edit product' : 'Add product'}
        onClose={() => setProductModal(null)}
        wide
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setProductModal(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={productMutations.create.isPending || productMutations.update.isPending}
              onClick={handleProductSubmit}
            >
              {productMutations.create.isPending || productMutations.update.isPending
                ? 'Saving...'
                : 'Save'}
            </button>
          </>
        }
      >
        <ProductForm
          values={productForm}
          categories={categories}
          onChange={setProductForm}
          error={productMutationError}
        />
      </Modal>

      <Modal
        open={!!deleteTarget}
        title="Confirm delete"
        onClose={() => setDeleteTarget(null)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleteTarget(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={productMutations.remove.isPending}
              onClick={handleDelete}
            >
              {productMutations.remove.isPending ? 'Deleting...' : 'Delete'}
            </button>
          </>
        }
      >
        {deleteError ? <div className="error-box">{getErrorMessage(deleteError)}</div> : null}
        <p>
          Are you sure you want to delete <strong>{deleteTarget?.name}</strong>? This action cannot be
          undone.
        </p>
      </Modal>
    </>
  );
}
