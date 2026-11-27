import Stripe from 'stripe';
import { PaymentAdapter } from './paymentAdapter.interface.js';

/**
 * Stripe Payment Adapter
 * Official Gateway for International & Card Payments via Stripe Checkout
 */
export class StripeAdapter extends PaymentAdapter {
  constructor() {
    super();
    this.secretKey = process.env.STRIPE_SECRET_KEY || 'sk_test_placeholder';
    this.webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || 'whsec_placeholder';
    this.stripe = new Stripe(this.secretKey);
  }

  /**
   * Helper to ensure the Stripe instance has the current secret key
   */
  getStripeInstance() {
    if (this.secretKey !== process.env.STRIPE_SECRET_KEY) {
      this.secretKey = process.env.STRIPE_SECRET_KEY || 'sk_test_placeholder';
      this.stripe = new Stripe(this.secretKey);
    }
    return this.stripe;
  }

  /**
   * Create a one-time Stripe Checkout Session
   * @param {Object} params { order, amount, currency, customer, returnUrl, cancelUrl, clientUrl }
   */
  async createPaymentSession({
    order,
    amount,
    currency = 'PKR',
    customer = {},
    returnUrl,
    cancelUrl,
    clientUrl = process.env.CLIENT_URL || 'http://localhost:5173',
  }) {
    const stripe = this.getStripeInstance();
    const targetAmount = amount || order.grandTotal;
    const stripeCurrency = (currency || 'pkr').toLowerCase();

    // Prepare line item description with order contents
    const itemsDescription = order.items && order.items.length > 0
      ? order.items.map((i) => `${i.quantity}x ${i.nameSnapshot}`).slice(0, 4).join(', ') +
        (order.items.length > 4 ? ` (+${order.items.length - 4} more)` : '')
      : 'Restaurant Dine-in / Takeaway Order';

    const defaultSuccessUrl = `${clientUrl}/orders?session_id={CHECKOUT_SESSION_ID}&status=success&orderId=${order._id}`;
    const defaultCancelUrl = `${clientUrl}/orders?session_id={CHECKOUT_SESSION_ID}&status=cancelled&orderId=${order._id}`;

    const sessionPayload = {
      mode: 'payment',
      line_items: [
        {
          price_data: {
            currency: stripeCurrency,
            product_data: {
              name: `Order #${order.orderNumber}`,
              description: itemsDescription,
            },
            unit_amount: Math.round(targetAmount * 100),
          },
          quantity: 1,
        },
      ],
      client_reference_id: order._id.toString(),
      metadata: {
        orderId: order._id.toString(),
        orderNumber: String(order.orderNumber),
        restaurantId: order.restaurantId ? order.restaurantId.toString() : '',
        branchId: order.branchId ? order.branchId.toString() : '',
        customerName: customer?.name || 'Walk-in Guest',
        customerPhone: customer?.phone || '',
      },
      success_url: returnUrl || defaultSuccessUrl,
      cancel_url: cancelUrl || defaultCancelUrl,
    };

    if (customer?.email) {
      sessionPayload.customer_email = customer.email;
    }

    const session = await stripe.checkout.sessions.create(sessionPayload);

    return {
      success: true,
      provider: 'stripe',
      sessionId: session.id,
      checkoutUrl: session.url,
      trackerToken: session.id,
      amount: targetAmount,
      currency: stripeCurrency.toUpperCase(),
      orderNumber: order.orderNumber,
    };
  }

  /**
   * Verify Webhook Signature from Stripe
   * Header: stripe-signature
   */
  verifyWebhookSignature({ rawBody, signature, customSecret = null }) {
    const secret = customSecret || process.env.STRIPE_WEBHOOK_SECRET || this.webhookSecret;
    if (!signature || !secret) {
      throw new Error('Missing Stripe signature or webhook secret.');
    }

    const stripe = this.getStripeInstance();
    // Stripe constructEvent requires buffer or raw string
    return stripe.webhooks.constructEvent(rawBody, signature, secret);
  }

  /**
   * Query Stripe Checkout Session status directly
   */
  async verifyPaymentStatus(trackerToken) {
    if (!trackerToken) {
      throw new Error('Tracker token / Checkout Session ID is required for Stripe verification.');
    }

    const stripe = this.getStripeInstance();
    const session = await stripe.checkout.sessions.retrieve(trackerToken, {
      expand: ['payment_intent'],
    });

    const isPaid = session.payment_status === 'paid';
    const txnRef = typeof session.payment_intent === 'object' && session.payment_intent !== null
      ? session.payment_intent.id
      : (session.payment_intent || session.id);

    return {
      isPaid,
      status: session.payment_status, // 'paid', 'unpaid', 'no_payment_required'
      transactionReference: txnRef,
      trackerToken: session.id,
      amount: session.amount_total ? session.amount_total / 100 : 0,
      currency: session.currency ? session.currency.toUpperCase() : 'PKR',
      metadata: session.metadata || {},
      customerEmail: session.customer_details?.email,
      session,
    };
  }
}

