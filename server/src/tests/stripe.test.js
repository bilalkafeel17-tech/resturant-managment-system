import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import Stripe from 'stripe';
import app from '../app.js';
import { connectDB, disconnectDB } from '../config/db.js';
import { seedDatabase } from '../utils/seeder.js';
import { getPaymentAdapter } from '../services/paymentAdapters/paymentAdapterFactory.js';
import { PAYMENT_METHODS, PAYMENT_STATUS } from '../config/constants.js';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { MenuItem } from '../models/MenuItem.js';

let authToken = '';
let cashierToken = '';
let branchId = '';
let testOrderId = '';
let testMenuItemId = '';
let stripeSessionId = '';
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

beforeAll(async () => {
  await connectDB();
  await seedDatabase();

  // Login as admin via Admin Portal endpoint
  const adminRes = await request(app)
    .post('/api/auth/admin/login')
    .send({
      email: 'admin@lahoregrill.pk',
      password: 'Admin@1234',
    });
  authToken = adminRes.body.token;
  branchId = adminRes.body.branches[0]._id;

  // Login as cashier
  const cashierRes = await request(app)
    .post('/api/auth/login')
    .send({
      email: 'cashier@lahoregrill.pk',
      password: 'Cashier@1234',
    });
  cashierToken = cashierRes.body.token;

  // Find an existing menu item
  const menuItem = await MenuItem.findOne({ isAvailable: true });
  testMenuItemId = menuItem._id.toString();

  // Create a fresh test order for Stripe checkout
  const orderRes = await request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${cashierToken}`)
    .send({
      branchId,
      orderType: 'dine_in',
      customerInfo: { name: 'Ahmad Khan', phone: '0300-9876543' },
      items: [
        {
          menuItemId: testMenuItemId,
          quantity: 1,
        },
      ],
      discountType: 'none',
      discountValue: 0,
      notes: 'Stripe Test Dine-in',
    });

  testOrderId = orderRes.body.order._id;
});

afterAll(async () => {
  await disconnectDB();
});

describe('Stripe Payment Gateway Integration Suite', () => {
  it('1. should resolve StripeAdapter from PaymentAdapterFactory', () => {
    const adapter = getPaymentAdapter(PAYMENT_METHODS.STRIPE);
    expect(adapter).toBeDefined();
    expect(typeof adapter.createPaymentSession).toBe('function');
    expect(typeof adapter.verifyWebhookSignature).toBe('function');
    expect(typeof adapter.verifyPaymentStatus).toBe('function');
  });

  it('2. should verify Stripe API connectivity with Sandbox test credentials', async () => {
    const account = await stripe.accounts.retrieve();
    expect(account).toBeDefined();
    expect(account.id).toBe('acct_1UZw180dL9SX1VUb');
  });

  it('3. should initiate a Stripe Checkout Session for the order', async () => {
    const res = await request(app)
      .post('/api/payments/initiate')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        orderId: testOrderId,
        paymentMethod: 'stripe',
        customerEmail: 'ahmad.khan@example.com',
        currency: 'PKR',
      });

    if (res.statusCode !== 200) {
      console.log('INITIATE FAILED:', res.statusCode, res.body, 'cashierToken length:', cashierToken?.length);
    }

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.paymentMethod).toBe('stripe');
    expect(res.body.session).toBeDefined();
    expect(res.body.session.provider).toBe('stripe');
    expect(res.body.session.checkoutUrl).toContain('https://checkout.stripe.com');
    expect(res.body.session.sessionId).toBeDefined();

    stripeSessionId = res.body.session.sessionId;

    // Verify a pending Payment record is saved in MongoDB
    const pendingPayment = await Payment.findOne({ providerTrackerToken: stripeSessionId });
    expect(pendingPayment).toBeDefined();
    expect(pendingPayment.status).toBe(PAYMENT_STATUS.PENDING);
    expect(pendingPayment.orderId.toString()).toBe(testOrderId);
    expect(pendingPayment.paymentMethod).toBe(PAYMENT_METHODS.STRIPE);
  });

  it('4. should retrieve Stripe Checkout Session status directly from Stripe API', async () => {
    const res = await request(app)
      .get(`/api/payments/stripe/session/${stripeSessionId}`)
      .set('Authorization', `Bearer ${cashierToken}`);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    // Newly created session is unpaid until customer completes it
    expect(res.body.isPaid).toBe(false);
    expect(res.body.status).toBe('unpaid');
  });

  it('5. should reject Stripe webhook with invalid signature', async () => {
    const res = await request(app)
      .post('/api/payments/webhook/stripe')
      .set('stripe-signature', 't=12345,v1=invalidsignaturevalue')
      .send({
        id: 'evt_test_123',
        type: 'checkout.session.completed',
      });

    expect(res.statusCode).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('6. should process checkout.session.completed webhook and mark order as PAID', async () => {
    // Construct a signed event or mock the verified webhook event payload
    // Using handleSuccessfulStripeCheckout logic or signed test event
    const mockSession = {
      id: stripeSessionId,
      object: 'checkout.session',
      payment_status: 'paid',
      amount_total: 174000, // Rs. 1740 in paisas
      currency: 'pkr',
      payment_intent: 'pi_test_stripe_integration_12345',
      customer_details: {
        name: 'Ahmad Khan',
        email: 'ahmad.khan@example.com',
      },
      metadata: {
        orderId: testOrderId,
        orderNumber: 'TEST-STRIPE-001',
      },
    };

    // We can simulate webhook processing using a custom test webhook secret
    const webhookSecret = 'whsec_test_secret_for_unit_tests';
    const payloadString = JSON.stringify({
      id: 'evt_test_session_completed',
      object: 'event',
      type: 'checkout.session.completed',
      data: { object: mockSession },
    });

    const header = stripe.webhooks.generateTestHeaderString({
      payload: payloadString,
      secret: webhookSecret,
    });

    // Temporarily set process.env.STRIPE_WEBHOOK_SECRET
    const originalSecret = process.env.STRIPE_WEBHOOK_SECRET;
    process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;

    try {
      const res = await request(app)
        .post('/api/payments/webhook/stripe')
        .set('stripe-signature', header)
        .set('Content-Type', 'application/json')
        .send(payloadString);

      expect(res.statusCode).toBe(200);
      expect(res.body.received).toBe(true);

      // Verify the order has been updated to PAID
      const updatedOrder = await Order.findById(testOrderId);
      expect(updatedOrder.paymentStatus).toBe(PAYMENT_STATUS.PAID);
      expect(updatedOrder.paidAt).toBeDefined();

      // Verify the Payment record is now PAID and has provider transaction reference
      const verifiedPayment = await Payment.findOne({ providerTrackerToken: stripeSessionId });
      expect(verifiedPayment).toBeDefined();
      expect(verifiedPayment.status).toBe(PAYMENT_STATUS.PAID);
      expect(verifiedPayment.transactionReference).toBe('pi_test_stripe_integration_12345');
      expect(verifiedPayment.providerMetadata.stripeSessionId).toBe(stripeSessionId);
    } finally {
      process.env.STRIPE_WEBHOOK_SECRET = originalSecret;
    }
  });

  it('7. should handle failed payment webhook properly', async () => {
    // Create an order and initiate session to test failure
    const orderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        branchId,
        orderType: 'takeaway',
        customerInfo: { name: 'Failed Card User' },
        items: [{ menuItemId: testMenuItemId, quantity: 1 }],
      });

    const failedOrderId = orderRes.body.order._id;
    const fakeTracker = `cs_test_failed_${Date.now()}`;

    // Create a pending payment
    await Payment.create({
      restaurantId: orderRes.body.order.restaurantId,
      branchId,
      orderId: failedOrderId,
      amount: 1500,
      currency: 'PKR',
      paymentMethod: PAYMENT_METHODS.STRIPE,
      status: PAYMENT_STATUS.PENDING,
      providerTrackerToken: fakeTracker,
    });

    const webhookSecret = 'whsec_test_secret_for_failed';
    const payloadString = JSON.stringify({
      id: 'evt_test_payment_failed',
      object: 'event',
      type: 'checkout.session.async_payment_failed',
      data: {
        object: {
          id: fakeTracker,
          last_payment_error: { message: 'Your card was declined.' },
        },
      },
    });

    const header = stripe.webhooks.generateTestHeaderString({
      payload: payloadString,
      secret: webhookSecret,
    });

    const origSecret = process.env.STRIPE_WEBHOOK_SECRET;
    process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;

    try {
      const res = await request(app)
        .post('/api/payments/webhook/stripe')
        .set('stripe-signature', header)
        .set('Content-Type', 'application/json')
        .send(payloadString);

      expect(res.statusCode).toBe(200);

      const failedPayment = await Payment.findOne({ providerTrackerToken: fakeTracker });
      expect(failedPayment.status).toBe(PAYMENT_STATUS.FAILED);

      const failedOrder = await Order.findById(failedOrderId);
      expect(failedOrder.paymentStatus).toBe(PAYMENT_STATUS.FAILED);
    } finally {
      process.env.STRIPE_WEBHOOK_SECRET = origSecret;
    }
  });

  it('8. should handle expired checkout session webhook properly', async () => {
    const expiredTracker = `cs_test_expired_${Date.now()}`;

    // Create a pending payment
    await Payment.create({
      restaurantId: (await Order.findById(testOrderId)).restaurantId,
      branchId,
      orderId: testOrderId,
      amount: 1500,
      currency: 'PKR',
      paymentMethod: PAYMENT_METHODS.STRIPE,
      status: PAYMENT_STATUS.PENDING,
      providerTrackerToken: expiredTracker,
    });

    const webhookSecret = 'whsec_test_secret_for_expired';
    const payloadString = JSON.stringify({
      id: 'evt_test_session_expired',
      object: 'event',
      type: 'checkout.session.expired',
      data: {
        object: {
          id: expiredTracker,
        },
      },
    });

    const header = stripe.webhooks.generateTestHeaderString({
      payload: payloadString,
      secret: webhookSecret,
    });

    const origSecret = process.env.STRIPE_WEBHOOK_SECRET;
    process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;

    try {
      const res = await request(app)
        .post('/api/payments/webhook/stripe')
        .set('stripe-signature', header)
        .set('Content-Type', 'application/json')
        .send(payloadString);

      expect(res.statusCode).toBe(200);

      const expiredPayment = await Payment.findOne({ providerTrackerToken: expiredTracker });
      expect(expiredPayment.status).toBe(PAYMENT_STATUS.CANCELLED);
    } finally {
      process.env.STRIPE_WEBHOOK_SECRET = origSecret;
    }
  });

  it('9. should list Stripe payments in payment history with filtering', async () => {
    const res = await request(app)
      .get('/api/payments/history?paymentMethod=stripe')
      .set('Authorization', `Bearer ${authToken}`);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.payments.length).toBeGreaterThan(0);
    const hasStripe = res.body.payments.every((p) => p.paymentMethod === 'stripe');
    expect(hasStripe).toBe(true);
  });

  it('10. should test one-time card payment flow using Stripe test card token (tok_visa)', async () => {
    // Process a test PaymentIntent with the standard Stripe test card token tok_visa
    // tok_visa is Stripe's official 4242 4242 4242 4242 test token
    const paymentIntent = await stripe.paymentIntents.create({
      amount: 2500, // $25.00
      currency: 'usd',
      payment_method_data: {
        type: 'card',
        card: { token: 'tok_visa' },
      },
      confirm: true,
      automatic_payment_methods: {
        enabled: true,
        allow_redirects: 'never',
      },
      description: 'Automated Test for Stripe Card Payment (tok_visa / 4242)',
    });

    expect(paymentIntent.status).toBe('succeeded');
    expect(paymentIntent.amount_received).toBe(2500);
    expect(paymentIntent.currency).toBe('usd');
  }, 20000);
});
