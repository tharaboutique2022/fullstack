import type { Request, Response } from 'express';
import { AppError } from '../../errors/AppError';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/apiResponse';
import { getRouteParam } from '../../utils/routeParams';
import { getValidatedBody, getValidatedQuery } from '../../utils/validatedRequest';
import type { AddOrderNoteInput, CreateOrderInput, CancelOrderInput, ListAdminOrdersQuery, UpdateOrderStatusInput } from './order.validation';
import * as orderService from './order.service';
import * as paymentService from '../payments/payment.service';

export const getCheckoutQuote = asyncHandler(async (req: Request, res: Response) => {
  const couponCode = typeof req.query.couponCode === 'string' ? req.query.couponCode : undefined;
  const quote = await orderService.getCheckoutQuote(req.user!.id, couponCode);
  sendSuccess(res, quote, 'Checkout quote fetched successfully');
});

export const listOrders = asyncHandler(async (req: Request, res: Response) => {
  const orders = await orderService.listOrders(req.user!.id);
  sendSuccess(res, orders, 'Orders fetched successfully');
});

export const getOrder = asyncHandler(async (req: Request, res: Response) => {
  const order = await orderService.getOrderById(req.user!.id, getRouteParam(req.params.id));
  sendSuccess(res, order, 'Order fetched successfully');
});

export const createOrder = asyncHandler(async (req: Request, res: Response) => {
  const idempotencyKey = req.header('Idempotency-Key')?.trim() || null;
  if (idempotencyKey && idempotencyKey.length > 100) {
    throw AppError.badRequest('Idempotency-Key must be at most 100 characters');
  }

  const { order, created } = await orderService.createOrderFromCart(
    req.user!.id,
    getValidatedBody<CreateOrderInput>(req),
    idempotencyKey
  );

  // A replayed request for an order that is already paid or cancelled has no payment to start.
  if (!created && (order.paymentStatus === 'paid' || order.status === 'cancelled')) {
    sendSuccess(res, { order, payment: null }, 'Order already placed', 200);
    return;
  }

  try {
    const payment = await paymentService.initiateOrderPayment(req.user!.id, order.id);
    sendSuccess(
      res,
      { order, payment },
      created ? 'Order placed successfully' : 'Order already placed',
      created ? 201 : 200
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Payment could not be started';
    sendSuccess(
      res,
      { order, payment: null, paymentError: message },
      'Order placed. Payment could not be started — retry from order details.',
      201
    );
  }
});

export const cancelOrder = asyncHandler(async (req: Request, res: Response) => {
  const order = await orderService.cancelOrderByUser(
    req.user!.id,
    getRouteParam(req.params.id),
    getValidatedBody<CancelOrderInput>(req)
  );
  sendSuccess(res, order, 'Order cancelled successfully');
});

export const listAdminOrders = asyncHandler(async (req: Request, res: Response) => {
  const result = await orderService.listAdminOrders(getValidatedQuery<ListAdminOrdersQuery>(req));
  sendSuccess(res, result, 'Orders fetched successfully');
});

export const getAdminOrder = asyncHandler(async (req: Request, res: Response) => {
  const order = await orderService.getAdminOrderById(getRouteParam(req.params.id));
  sendSuccess(res, order, 'Order fetched successfully');
});

export const retryOrderRefund = asyncHandler(async (req: Request, res: Response) => {
  const order = await orderService.retryOrderRefund(getRouteParam(req.params.id));
  sendSuccess(res, order, order.refundError ? 'Refund failed again' : 'Refund completed');
});

export const updateOrderStatus = asyncHandler(async (req: Request, res: Response) => {
  const order = await orderService.updateOrderStatus(
    getRouteParam(req.params.id),
    getValidatedBody<UpdateOrderStatusInput>(req),
    req.user!.id
  );
  sendSuccess(res, order, 'Order status updated successfully');
});

export const addOrderNote = asyncHandler(async (req: Request, res: Response) => {
  const order = await orderService.addOrderNote(
    getRouteParam(req.params.id),
    getValidatedBody<AddOrderNoteInput>(req),
    req.user!.id
  );
  sendSuccess(res, order, 'Note added', 201);
});
