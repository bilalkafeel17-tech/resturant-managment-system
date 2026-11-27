import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { AuditLog } from '../models/AuditLog.js';
import { getPaymentAdapter } from '../services/paymentAdapters/paymentAdapterFactory.js';
import { PAYMENT_METHODS, PAYMENT_STATUS, ORDER_STATUS } from '../config/constants.js';

/**
 * Common handler for a verified successful Stripe checkout
 */
export async function handleSuccessfulStripeCheckout(session, io, fallbackUserId = null) {
  const orderId = session.metadata?.orderId || session.client_reference_id;
  if (!orderId) {
    console.warn('[Stripe] Checkout session missing orderId in metadata or client_reference_id.');
    return null;
  }

  const order = await Order.findById(orderId);
  if (!order) {
    console.warn(`[Stripe] Order ${orderId} not found.`);
    return null;
  }

  const txnReference =
    typeof session.payment_intent === 'object' && session.payment_intent !== null
      ? session.payment_intent.id
      : session.payment_intent || session.id;

  const paymentAmount = session.amount_total ? session.amount_total / 100 : order.grandTotal;

  // Find existing payment or create one
  let payment = await Payment.findOne({
    $or: [{ providerTrackerToken: session.id }, { transactionReference: txnReference }],
  });

  const processedById = session.metadata?.userId || fallbackUserId || order.cashierId || null;

  if (payment) {
    payment.status = PAYMENT_STATUS.PAID;
    payment.transactionReference = txnReference;
    payment.paidAt = payment.paidAt || new Date();
    payment.providerMetadata = {
      ...payment.providerMetadata,
      stripeSessionId: session.id,
      paymentIntentId: txnReference,
      customerDetails: session.customer_details,
      amountTotal: session.amount_total,
      currency: session.currency,
    };
    if (processedById && !payment.processedBy) {
      payment.processedBy = processedById;
    }
    await payment.save();
  } else {
    payment = await Payment.create({
      restaurantId: order.restaurantId,
      branchId: order.branchId,
      orderId: order._id,
      amount: paymentAmount,
      currency: (session.currency || 'PKR').toUpperCase(),
      paymentMethod: PAYMENT_METHODS.STRIPE,
      status: PAYMENT_STATUS.PAID,
      transactionReference: txnReference,
      providerTrackerToken: session.id,
      providerMetadata: {
        stripeSessionId: session.id,
        paymentIntentId: txnReference,
        customerDetails: session.customer_details,
        amountTotal: session.amount_total,
        currency: session.currency,
      },
      processedBy: processedById,
      paidAt: new Date(),
    });
  }

  // Update Order payment status
  if (order.paymentStatus !== PAYMENT_STATUS.PAID) {
    order.paymentStatus = PAYMENT_STATUS.PAID;
    order.paidAt = new Date();
    await order.save();
  }

  // Audit Log
  try {
    await AuditLog.create({
      restaurantId: order.restaurantId,
      userId: payment.processedBy || null,
      userName: session.customer_details?.name || session.metadata?.customerName || 'Stripe Customer',
      action: 'PAYMENT_RECEIVED',
      resource: 'Payment',
      resourceId: payment._id.toString(),
      details: {
        orderNumber: order.orderNumber,
        amount: paymentAmount,
        method: PAYMENT_METHODS.STRIPE,
        stripeSessionId: session.id,
        transactionReference: txnReference,
      },
    });
  } catch (logErr) {
    console.error('[Stripe AuditLog Error]:', logErr.message);
  }

  // Emit Socket.IO Event
  if (io) {
    const room = `room:${order.restaurantId}:${order.branchId}`;
    io.to(room).emit('payment_completed', {
      orderId: order._id,
      orderNumber: order.orderNumber,
      payment,
    });
  }

  return { order, payment };
}

export const paymentController = {
  /**
   * Initiate Payment Session (Stripe / Safepay / Cash / Card)
   */
  async initiatePayment(req, res, next) {
    try {
      const { orderId, paymentMethod = PAYMENT_METHODS.CASH, cashGiven = 0, currency = 'PKR' } = req.body;

      const order = await Order.findOne({ _id: orderId, restaurantId: req.restaurantId });
      if (!order) {
        return res.status(404).json({ success: false, message: 'Order not found.' });
      }

      if (order.paymentStatus === PAYMENT_STATUS.PAID) {
        return res.status(400).json({ success: false, message: 'This order has already been paid.' });
      }

      const adapter = getPaymentAdapter(paymentMethod);
      const sessionResult = await adapter.createPaymentSession({
        order,
        amount: order.grandTotal,
        currency,
        cashGiven,
        customer: {
          ...order.customerInfo,
          email: req.body.customerEmail || order.customerInfo?.email,
          userId: req.user?._id?.toString(),
        },
        clientUrl: process.env.CLIENT_URL || `${req.protocol}://${req.get('host')}`,
      });

      // Track pending payment for Stripe
      if (paymentMethod === PAYMENT_METHODS.STRIPE && sessionResult.sessionId) {
        await Payment.findOneAndUpdate(
          { providerTrackerToken: sessionResult.sessionId },
          {
            restaurantId: req.restaurantId,
            branchId: order.branchId,
            orderId: order._id,
            amount: order.grandTotal,
            currency: currency.toUpperCase(),
            paymentMethod: PAYMENT_METHODS.STRIPE,
            status: PAYMENT_STATUS.PENDING,
            transactionReference: sessionResult.sessionId,
            providerTrackerToken: sessionResult.sessionId,
            processedBy: req.user?._id,
            providerMetadata: {
              checkoutUrl: sessionResult.checkoutUrl,
              customer: order.customerInfo,
            },
          },
          { upsert: true, new: true }
        );
      }

      res.status(200).json({
        success: true,
        orderId: order._id,
        orderNumber: order.orderNumber,
        grandTotal: order.grandTotal,
        paymentMethod,
        session: sessionResult,
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Confirm Payment (Cash / In-store POS Card / Sandbox Safepay confirmation)
   */
  async confirmPayment(req, res, next) {
    try {
      const {
        orderId,
        paymentMethod = PAYMENT_METHODS.CASH,
        amount,
        cashGiven = 0,
        changeReturned = 0,
        transactionReference = '',
        providerTrackerToken = '',
        idempotencyKey = null,
      } = req.body;

      const order = await Order.findOne({ _id: orderId, restaurantId: req.restaurantId });
      if (!order) {
        return res.status(404).json({ success: false, message: 'Order not found.' });
      }

      if (order.paymentStatus === PAYMENT_STATUS.PAID) {
        return res.status(400).json({ success: false, message: 'Order has already been paid.' });
      }

      // Check Idempotency Key to prevent double charges
      if (idempotencyKey) {
        const existingPayment = await Payment.findOne({ idempotencyKey });
        if (existingPayment) {
          return res.status(200).json({
            success: true,
            message: 'Payment already processed (idempotent result).',
            payment: existingPayment,
          });
        }
      }

      const paymentAmount = Number(amount) || order.grandTotal;

      const payment = await Payment.create({
        restaurantId: req.restaurantId,
        branchId: order.branchId,
        orderId: order._id,
        amount: paymentAmount,
        currency: 'PKR',
        paymentMethod,
        status: PAYMENT_STATUS.PAID,
        transactionReference: transactionReference || `TXN_${Date.now()}`,
        providerTrackerToken,
        idempotencyKey,
        cashGiven: Number(cashGiven),
        changeReturned: Number(changeReturned),
        processedBy: req.user._id,
        paidAt: new Date(),
      });

      // Update Order payment status
      order.paymentStatus = PAYMENT_STATUS.PAID;
      order.paidAt = new Date();
      await order.save();

      // Audit Log
      await AuditLog.create({
        restaurantId: req.restaurantId,
        userId: req.user._id,
        userName: req.user.name,
        action: 'PAYMENT_RECEIVED',
        resource: 'Payment',
        resourceId: payment._id.toString(),
        details: {
          orderNumber: order.orderNumber,
          amount: paymentAmount,
          method: paymentMethod,
        },
      });

      // Emit Socket.IO Event
      const io = req.app.get('io');
      if (io) {
        const room = `room:${order.restaurantId}:${order.branchId}`;
        io.to(room).emit('payment_completed', {
          orderId: order._id,
          orderNumber: order.orderNumber,
          payment,
        });
      }

      res.status(200).json({
        success: true,
        message: 'Payment processed successfully!',
        payment,
        order,
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Webhook handler for Stripe Checkout callbacks
   */
  async handleStripeWebhook(req, res, next) {
    try {
      const signature = req.headers['stripe-signature'];
      const adapter = getPaymentAdapter(PAYMENT_METHODS.STRIPE);

      if (!signature) {
        return res.status(400).json({ success: false, message: 'Missing Stripe signature header.' });
      }

      let event;
      try {
        event = adapter.verifyWebhookSignature({
          rawBody: req.rawBody || req.body,
          signature,
        });
      } catch (err) {
        console.error('[Stripe Webhook Signature Verification Error]:', err.message);
        return res.status(400).json({ success: false, message: `Webhook Signature Verification Error: ${err.message}` });
      }

      const io = req.app.get('io');

      switch (event.type) {
        case 'checkout.session.completed': {
          const session = event.data.object;
          if (session.payment_status === 'paid') {
            await handleSuccessfulStripeCheckout(session, io);
          }
          break;
        }

        case 'checkout.session.async_payment_failed':
        case 'payment_intent.payment_failed': {
          const sessionOrIntent = event.data.object;
          const trackerId = sessionOrIntent.id;
          const payment = await Payment.findOneAndUpdate(
            { $or: [{ providerTrackerToken: trackerId }, { transactionReference: trackerId }] },
            {
              status: PAYMENT_STATUS.FAILED,
              notes: sessionOrIntent.last_payment_error?.message || 'Payment failed reported by Stripe',
            },
            { new: true }
          );
          if (payment) {
            await Order.findByIdAndUpdate(payment.orderId, { paymentStatus: PAYMENT_STATUS.FAILED });
          }
          break;
        }

        case 'checkout.session.expired': {
          const session = event.data.object;
          await Payment.findOneAndUpdate(
            { providerTrackerToken: session.id, status: PAYMENT_STATUS.PENDING },
            { status: PAYMENT_STATUS.CANCELLED, notes: 'Stripe Checkout session expired' }
          );
          break;
        }

        default:
          // Ignore unhandled event types
          break;
      }

      res.status(200).json({ received: true });
    } catch (error) {
      console.error('[Stripe Webhook Processing Error]:', error);
      next(error);
    }
  },

  /**
   * Verify and fetch Stripe Checkout Session Status directly
   * Verifies payment authenticity against Stripe API (never trusting frontend alone)
   */
  async getStripeSessionStatus(req, res, next) {
    try {
      const { sessionId } = req.params;
      if (!sessionId) {
        return res.status(400).json({ success: false, message: 'Session ID is required.' });
      }

      const adapter = getPaymentAdapter(PAYMENT_METHODS.STRIPE);
      const statusData = await adapter.verifyPaymentStatus(sessionId);

      if (statusData.isPaid) {
        // Securely process checkout settlement
        const io = req.app.get('io');
        const result = await handleSuccessfulStripeCheckout(statusData.session, io, req.user?._id);

        return res.status(200).json({
          success: true,
          isPaid: true,
          status: statusData.status,
          order: result?.order,
          payment: result?.payment,
        });
      }

      res.status(200).json({
        success: true,
        isPaid: false,
        status: statusData.status,
        message: 'Payment has not been settled yet.',
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Webhook handler for Safepay Checkout callbacks
   */
  async handleSafepayWebhook(req, res, next) {
    try {
      const signature = req.headers['x-sfpy-signature'];
      const adapter = getPaymentAdapter(PAYMENT_METHODS.SAFEPAY);

      const isValid = adapter.verifyWebhookSignature({
        payload: req.body,
        signature,
      });

      if (!isValid && process.env.NODE_ENV === 'production') {
        return res.status(401).json({ success: false, message: 'Invalid webhook signature.' });
      }

      const { data, event } = req.body;
      const trackerToken = data?.tracker?.token || data?.token;
      const amount = data?.tracker?.amount;

      if (trackerToken) {
        const existingPayment = await Payment.findOne({ providerTrackerToken: trackerToken });
        if (existingPayment && existingPayment.status === PAYMENT_STATUS.PAID) {
          return res.status(200).json({ success: true, message: 'Notification already processed.' });
        }
      }

      res.status(200).json({ success: true, message: 'Webhook received.' });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Get payments history
   */
  async getPayments(req, res, next) {
    try {
      const { branchId, paymentMethod, status, startDate, endDate, page = 1, limit = 25 } = req.query;
      const targetBranchId = branchId || req.branchId;

      const query = {
        restaurantId: req.restaurantId,
      };

      if (targetBranchId) query.branchId = targetBranchId;
      if (paymentMethod) query.paymentMethod = paymentMethod;
      if (status) query.status = status;

      if (startDate || endDate) {
        query.createdAt = {};
        if (startDate) query.createdAt.$gte = new Date(startDate);
        if (endDate) {
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
          query.createdAt.$lte = end;
        }
      }

      const skip = (Number(page) - 1) * Number(limit);
      const [payments, total] = await Promise.all([
        Payment.find(query)
          .populate('orderId', 'orderNumber customerInfo grandTotal')
          .populate('processedBy', 'name')
          .populate('branchId', 'name code')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(Number(limit)),
        Payment.countDocuments(query),
      ]);

      res.status(200).json({
        success: true,
        count: payments.length,
        total,
        page: Number(page),
        pages: Math.ceil(total / Number(limit)) || 1,
        payments,
      });
    } catch (error) {
      next(error);
    }
  },
};
