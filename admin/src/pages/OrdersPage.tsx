import { useState } from 'react';
import type { Order, OrderEvent, OrderStatus } from '@ecomm/shared/api.types';
import { ORDER_STATUS_TRANSITIONS } from '@ecomm/shared';
import { formatInstantInTimeZone, formatIndianMobileDisplay } from '@ecomm/shared';
import { useRole } from '@/hooks/useRole';
import { useAdminOrders, useOrderNoteMutation, useOrderStatusMutation, useRetryOrderRefundMutation } from '@/hooks/useOperations';
import { ExportButton } from '@/components/ExportButton';
import { QueryState } from '@/components/QueryState';
import { Modal } from '@/components/Modal';
import { OrderInvoices } from '@/components/OrderInvoices';
import { getErrorMessage } from '@/lib/apiClient';

const ORDER_STATUSES: OrderStatus[] = [
  'pending',
  'confirmed',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
];

function formatIst(iso: string) {
  return formatInstantInTimeZone(iso, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function displayPhone(phone?: string | null) {
  return phone ? formatIndianMobileDisplay(phone) : '—';
}

function describeEvent(event: OrderEvent): string {
  switch (event.type) {
    case 'created':
      return 'Order placed';
    case 'paid':
      return 'Payment received';
    case 'status_changed':
      return `Status: ${event.fromStatus} → ${event.toStatus}`;
    case 'tracking_added':
      return 'Tracking details saved';
    case 'cancelled':
      return 'Cancelled';
    case 'expired':
      return 'Expired (payment not completed)';
    case 'refunded':
      return 'Refunded';
    default:
      return event.customerVisible ? 'Note (visible to customer)' : 'Internal note';
  }
}

function statusLabel(status: OrderStatus) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export function OrdersPage() {
  const { canManage } = useRole();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<OrderStatus | ''>('');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [nextStatus, setNextStatus] = useState<OrderStatus>('pending');
  const [courierName, setCourierName] = useState('');
  const [trackingId, setTrackingId] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [statusNote, setStatusNote] = useState('');
  const [noteText, setNoteText] = useState('');
  const [noteVisible, setNoteVisible] = useState(false);

  const ordersQuery = useAdminOrders({
    page,
    status: statusFilter || undefined,
    search: search.trim() || undefined,
  });
  const statusMutation = useOrderStatusMutation();
  const retryRefund = useRetryOrderRefundMutation();
  const noteMutation = useOrderNoteMutation();

  function fillForm(order: Order) {
    setNextStatus(order.status);
    setCourierName(order.courierName ?? '');
    setTrackingId(order.trackingId ?? '');
    setTrackingUrl(order.trackingUrl ?? '');
    setStatusNote('');
  }

  function openOrder(order: Order) {
    setSelectedOrder(order);
    fillForm(order);
    setNoteText('');
    setNoteVisible(false);
    statusMutation.reset();
    noteMutation.reset();
  }

  const shipping = nextStatus === 'shipped';
  const trackingChanged =
    shipping &&
    selectedOrder != null &&
    (courierName.trim() !== (selectedOrder.courierName ?? '') ||
      trackingId.trim() !== (selectedOrder.trackingId ?? '') ||
      trackingUrl.trim() !== (selectedOrder.trackingUrl ?? ''));
  const canSave =
    !!selectedOrder &&
    (nextStatus !== selectedOrder.status || trackingChanged) &&
    (!shipping || (courierName.trim() !== '' && trackingId.trim() !== ''));

  async function handleStatusUpdate() {
    if (!selectedOrder) return;
    const updated = await statusMutation.mutateAsync({
      id: selectedOrder.id,
      status: nextStatus,
      ...(shipping
        ? { courierName: courierName.trim(), trackingId: trackingId.trim(), trackingUrl: trackingUrl.trim() || null }
        : {}),
      ...(statusNote.trim() ? { note: statusNote.trim() } : {}),
    });
    // The response carries the refund result, so a failed refund shows up immediately.
    setSelectedOrder((current) => (current ? { ...current, ...updated, user: current.user } : null));
    fillForm(updated);
  }

  async function handleAddNote() {
    if (!selectedOrder || !noteText.trim()) return;
    const updated = await noteMutation.mutateAsync({
      id: selectedOrder.id,
      note: noteText.trim(),
      visibleToCustomer: noteVisible,
    });
    setSelectedOrder((current) => (current ? { ...current, ...updated, user: current.user } : null));
    setNoteText('');
    setNoteVisible(false);
  }

  async function handleRetryRefund() {
    if (!selectedOrder) return;
    const updated = await retryRefund.mutateAsync(selectedOrder.id);
    setSelectedOrder((current) => (current ? { ...current, ...updated, user: current.user } : null));
  }

  const totalPages = ordersQuery.data?.pagination.totalPages ?? 1;

  return (
    <>
      <div className="topbar">
        <div>
          <h2>Orders</h2>
          <p className="muted">View and update customer product orders.</p>
        </div>
        <ExportButton kind="orders" status={statusFilter || undefined} />
        <input
          className="filter-select"
          type="search"
          placeholder="Search number or customer…"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
        <select
          className="filter-select"
          value={statusFilter}
          onChange={(event) => {
            setStatusFilter(event.target.value as OrderStatus | '');
            setPage(1);
          }}
        >
          <option value="">All statuses</option>
          {ORDER_STATUSES.map((status) => (
            <option key={status} value={status}>
              {statusLabel(status)}
            </option>
          ))}
        </select>
      </div>

      <QueryState
        isLoading={ordersQuery.isPending && !ordersQuery.data}
        isError={ordersQuery.isError}
        error={ordersQuery.error}
        isEmpty={!ordersQuery.data?.items.length}
        emptyMessage="No orders yet."
      >
        <div className="card section-card">
          <table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Phone</th>
                <th>Total</th>
                <th>Status</th>
                <th>Placed</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {ordersQuery.data?.items.map((order) => (
                <tr key={order.id}>
                  <td>{order.orderNumber}</td>
                  <td>
                    <div>{order.user?.name ?? '—'}</div>
                    <div className="muted">{order.user?.email ?? order.userId}</div>
                  </td>
                  <td>{displayPhone(order.contactPhone ?? order.user?.phone)}</td>
                  <td>₹{order.totalAmount}</td>
                  <td>
                    <span className={`status-pill status-${order.status}`}>
                      {statusLabel(order.status)}
                    </span>
                  </td>
                  <td>{formatIst(order.createdAt)}</td>
                  <td className="table-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => openOrder(order)}
                    >
                      View
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {totalPages > 1 ? (
            <div className="pagination">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((current) => current - 1)}
              >
                Previous
              </button>
              <span className="muted">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={page >= totalPages}
                onClick={() => setPage((current) => current + 1)}
              >
                Next
              </button>
            </div>
          ) : null}
        </div>
      </QueryState>

      <Modal
        open={!!selectedOrder}
        title={selectedOrder ? `Order ${selectedOrder.orderNumber}` : 'Order'}
        onClose={() => setSelectedOrder(null)}
        wide
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setSelectedOrder(null)}>
              Close
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={statusMutation.isPending || !canSave}
              onClick={handleStatusUpdate}
            >
              {statusMutation.isPending ? 'Saving…' : nextStatus === selectedOrder?.status ? 'Save tracking' : 'Update status'}
            </button>
          </>
        }
      >
        {selectedOrder ? (
          <>
            <div className="detail-grid">
              <div>
                <div className="muted">Customer</div>
                <div>{selectedOrder.user?.name ?? '—'}</div>
                <div className="muted">{selectedOrder.user?.email}</div>
              </div>
              <div>
                <div className="muted">Delivery phone</div>
                <div>{displayPhone(selectedOrder.contactPhone ?? selectedOrder.user?.phone)}</div>
              </div>
              <div>
                <div className="muted">Shipping address</div>
                <div>{selectedOrder.shippingAddress ?? '—'}</div>
              </div>
              <div>
                <div className="muted">Status</div>
                <select
                  className="filter-select"
                  value={nextStatus}
                  onChange={(event) => setNextStatus(event.target.value as OrderStatus)}
                >
                  {[selectedOrder.status, ...ORDER_STATUS_TRANSITIONS[selectedOrder.status]].map((status) => (
                    <option key={status} value={status}>
                      {statusLabel(status)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="muted">Payment</div>
                <div>
                  {selectedOrder.paymentStatus.charAt(0).toUpperCase() + selectedOrder.paymentStatus.slice(1)}
                </div>
                {selectedOrder.refundedAt ? (
                  <div className="muted">
                    Refunded ₹{selectedOrder.refundAmount} ({selectedOrder.refundId})
                  </div>
                ) : null}
                {selectedOrder.refundError ? (
                  <div className="form-error">
                    Refund failed: {selectedOrder.refundError}. Retry, or refund manually in the Razorpay dashboard.
                  </div>
                ) : null}
                {canManage &&
                selectedOrder.refundError &&
                selectedOrder.status === 'cancelled' &&
                selectedOrder.paymentStatus === 'paid' &&
                !selectedOrder.refundId ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={retryRefund.isPending}
                    onClick={handleRetryRefund}
                  >
                    {retryRefund.isPending ? 'Retrying…' : 'Retry refund'}
                  </button>
                ) : null}
                {retryRefund.error ? (
                  <div className="form-error">{getErrorMessage(retryRefund.error)}</div>
                ) : null}
              </div>
              <div>
                <div className="muted">Placed at (IST)</div>
                <div>{formatIst(selectedOrder.createdAt)}</div>
              </div>
            </div>

            {shipping ? (
              <div className="detail-grid" style={{ marginTop: 16 }}>
                <label>
                  <div className="muted">Courier *</div>
                  <input
                    value={courierName}
                    maxLength={100}
                    placeholder="Delhivery, DTDC, Blue Dart…"
                    onChange={(event) => setCourierName(event.target.value)}
                  />
                </label>
                <label>
                  <div className="muted">Tracking number *</div>
                  <input value={trackingId} maxLength={100} onChange={(event) => setTrackingId(event.target.value)} />
                </label>
                <label>
                  <div className="muted">Tracking link (optional)</div>
                  <input
                    value={trackingUrl}
                    maxLength={500}
                    placeholder="Built automatically for well-known couriers"
                    onChange={(event) => setTrackingUrl(event.target.value)}
                  />
                </label>
              </div>
            ) : null}
            {nextStatus !== selectedOrder.status ? (
              <label style={{ display: 'block', marginTop: 12 }}>
                <div className="muted">Note for the customer timeline (optional)</div>
                <input value={statusNote} maxLength={500} onChange={(event) => setStatusNote(event.target.value)} />
              </label>
            ) : null}

            {statusMutation.error ? (
              <p className="form-error">{getErrorMessage(statusMutation.error)}</p>
            ) : null}

            <h4 style={{ marginTop: 24 }}>History</h4>
            <table>
              <tbody>
                {[...selectedOrder.events].reverse().map((event) => (
                  <tr key={event.id}>
                    <td>{formatIst(event.createdAt)}</td>
                    <td>
                      {describeEvent(event)}
                      {event.note ? <div className="muted">{event.note}</div> : null}
                    </td>
                    <td className="muted">{event.actor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ marginTop: 12 }}>
              <input
                value={noteText}
                maxLength={500}
                placeholder="Add a note"
                onChange={(event) => setNoteText(event.target.value)}
              />
              <label style={{ marginLeft: 12 }}>
                <input type="checkbox" checked={noteVisible} onChange={(event) => setNoteVisible(event.target.checked)} /> Show to
                customer
              </label>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ marginLeft: 12 }}
                disabled={noteMutation.isPending || !noteText.trim()}
                onClick={handleAddNote}
              >
                Add note
              </button>
              {noteMutation.error ? <p className="form-error">{getErrorMessage(noteMutation.error)}</p> : null}
            </div>

            <h4 style={{ marginTop: 24 }}>Items</h4>
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Variant</th>
                  <th>Qty</th>
                  <th>Price</th>
                </tr>
              </thead>
              <tbody>
                {selectedOrder.items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.productName}</td>
                    <td>{item.variantTitle ?? '—'}</td>
                    <td>{item.quantity}</td>
                    <td>₹{item.priceAtOrder}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="detail-totals">
              <div>
                <span className="muted">Subtotal</span>
                <span>₹{selectedOrder.subtotal}</span>
              </div>
              <div>
                <span className="muted">Platform fee</span>
                <span>₹{selectedOrder.platformFee}</span>
              </div>
              <div>
                <span className="muted">Shipping</span>
                <span>₹{selectedOrder.shippingCharge}</span>
              </div>
              <div className="detail-total-row">
                <span>Total</span>
                <span>₹{selectedOrder.totalAmount}</span>
              </div>
            </div>

            {selectedOrder.paymentStatus === 'paid' || selectedOrder.paymentStatus === 'refunded' ? <OrderInvoices orderId={selectedOrder.id} /> : null}

            {selectedOrder.notes ? (
              <>
                <h4 style={{ marginTop: 16 }}>Notes</h4>
                <p>{selectedOrder.notes}</p>
              </>
            ) : null}
          </>
        ) : null}
      </Modal>
    </>
  );
}
