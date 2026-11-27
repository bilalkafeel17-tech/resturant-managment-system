import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import request from 'supertest';
import app from '../app.js';
import { connectDB, disconnectDB } from '../config/db.js';
import { seedDatabase } from '../utils/seeder.js';
import { User } from '../models/User.js';
import { Restaurant } from '../models/Restaurant.js';
import { Branch } from '../models/Branch.js';
import { ROLES } from '../config/constants.js';

let adminCookie = '';
let superadminToken = '';
let cashierToken = '';
let managerToken = '';
let otherRestaurantBranchId = '';

beforeAll(async () => {
  await connectDB();
  await seedDatabase();

  // Create a second isolated tenant (restaurant + branch) for cross-tenant isolation tests
  const otherRestaurant = await Restaurant.create({
    name: 'Karachi Biryani House',
    slug: `karachi-biryani-${Date.now()}`,
    currency: 'PKR',
  });
  const otherBranch = await Branch.create({
    restaurantId: otherRestaurant._id,
    name: 'Clifton Branch',
    code: 'CLF-01',
    address: 'Block 4 Clifton',
    city: 'Karachi',
    phone: '021-35800000',
    isMain: true,
  });
  otherRestaurantBranchId = otherBranch._id.toString();
});

afterAll(async () => {
  await disconnectDB();
});

describe('Security & Admin Separation Tests', () => {
  it('1. Admin CANNOT log in through the staff login interface (/api/auth/login)', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@lahoregrill.pk', password: 'Admin@1234' });

    expect(res.statusCode).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.token).toBeUndefined();
  });

  it('2. Superadmin CANNOT log in through the staff login interface (/api/auth/login)', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'superadmin@servora.io', password: 'SuperAdmin@1234' });

    expect(res.statusCode).toBe(403);
    expect(res.body.success).toBe(false);
  });

  it('3. Staff (Cashier/Manager/Kitchen) CANNOT log in through the admin login interface (/api/auth/admin/login)', async () => {
    for (const [email, password] of [
      ['cashier@lahoregrill.pk', 'Cashier@1234'],
      ['manager.gulberg@lahoregrill.pk', 'Manager@1234'],
      ['kitchen@lahoregrill.pk', 'Kitchen@1234'],
    ]) {
      const res = await request(app)
        .post('/api/auth/admin/login')
        .send({ email, password });

      expect(res.statusCode).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.token).toBeUndefined();
    }
  });

  it('4. Admin login sets HTTP-only SameSite cookie and never exposes password', async () => {
    const res = await request(app)
      .post('/api/auth/admin/login')
      .send({ email: 'admin@lahoregrill.pk', password: 'Admin@1234' });

    expect(res.statusCode).toBe(200);
    expect(res.body.user.password).toBeUndefined();

    const setCookie = res.headers['set-cookie'];
    expect(setCookie).toBeDefined();
    const cookieStr = setCookie.join(';');
    expect(cookieStr).toContain('servora_token=');
    expect(cookieStr).toContain('HttpOnly');
    expect(cookieStr).toContain('SameSite=Lax');

    adminCookie = setCookie[0].split(';')[0];

    const superRes = await request(app)
      .post('/api/auth/admin/login')
      .send({ email: 'superadmin@servora.io', password: 'SuperAdmin@1234' });
    expect(superRes.statusCode).toBe(200);
    superadminToken = superRes.body.token;
  });

  it('5. Authentication works via HTTP-only cookie (e.g. after page refresh /auth/me)', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Cookie', [adminCookie]);

    expect(res.statusCode).toBe(200);
    expect(res.body.user.email).toBe('admin@lahoregrill.pk');
    expect(res.body.user.password).toBeUndefined();
  });

  it('6. Unauthorized users cannot access protected or admin routes', async () => {
    const res1 = await request(app).get('/api/admin/overview');
    expect(res1.statusCode).toBe(401);

    const res2 = await request(app).get('/api/staff');
    expect(res2.statusCode).toBe(401);
  });

  it('7. Staff cannot access Admin Portal API endpoints even with valid staff token', async () => {
    const cashierRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'cashier@lahoregrill.pk', password: 'Cashier@1234' });
    cashierToken = cashierRes.body.token;

    const managerRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'manager.gulberg@lahoregrill.pk', password: 'Manager@1234' });
    managerToken = managerRes.body.token;

    const adminEndpoints = [
      '/api/admin/overview',
      '/api/admin/restaurants',
      '/api/admin/users',
      '/api/admin/audit-logs',
      '/api/admin/sessions',
    ];

    for (const ep of adminEndpoints) {
      const r1 = await request(app).get(ep).set('Authorization', `Bearer ${cashierToken}`);
      expect(r1.statusCode).toBe(403);

      const r2 = await request(app).get(ep).set('Authorization', `Bearer ${managerToken}`);
      expect(r2.statusCode).toBe(403);
    }
  });

  it('8. Tenant isolation prevents accessing another restaurant branch via x-branch-id', async () => {
    const res = await request(app)
      .get('/api/orders')
      .set('Authorization', `Bearer ${managerToken}`)
      .set('x-branch-id', otherRestaurantBranchId);

    expect(res.statusCode).toBe(403);
  });

  it('9. Restaurant admin cannot escalate privileges to superadmin', async () => {
    const res = await request(app)
      .post('/api/admin/users')
      .set('Cookie', [adminCookie])
      .send({
        name: 'Rogue Super',
        email: 'rogue@lahoregrill.pk',
        password: 'StrongPass@123',
        role: ROLES.SUPERADMIN,
      });

    expect(res.statusCode).toBe(403);
  });

  it('10. Logout invalidates the server-side session so old cookie/token is rejected', async () => {
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', [adminCookie]);

    expect(logoutRes.statusCode).toBe(200);

    // Replaying the same cookie after logout must fail with 401
    const afterLogout = await request(app)
      .get('/api/auth/me')
      .set('Cookie', [adminCookie]);

    expect(afterLogout.statusCode).toBe(401);
  });

  it('11. Password reset flow works securely and revokes old sessions', async () => {
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'kitchen@lahoregrill.pk', password: 'Kitchen@1234' });
    const oldToken = loginRes.body.token;

    const forgotRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'kitchen@lahoregrill.pk' });
    expect(forgotRes.statusCode).toBe(200);

    // Simulate user receiving reset token and resetting password
    const rawToken = crypto.randomBytes(32).toString('hex');
    const hashed = crypto.createHash('sha256').update(rawToken).digest('hex');
    await User.updateOne(
      { email: 'kitchen@lahoregrill.pk' },
      { passwordResetToken: hashed, passwordResetExpires: new Date(Date.now() + 600000) }
    );

    const resetRes = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: rawToken, password: 'NewKitchen@2026' });
    expect(resetRes.statusCode).toBe(200);

    // Old session token must be invalidated
    const oldMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldToken}`);
    expect(oldMe.statusCode).toBe(401);

    // New password works
    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'kitchen@lahoregrill.pk', password: 'NewKitchen@2026' });
    expect(newLogin.statusCode).toBe(200);
  });

  it('12. Brute-force protection locks account after 5 failed attempts', async () => {
    for (let i = 0; i < 5; i++) {
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'cashier@lahoregrill.pk', password: 'WrongPassword1!' });
    }

    const lockedRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'cashier@lahoregrill.pk', password: 'Cashier@1234' });

    expect(lockedRes.statusCode).toBe(423);
  });
});
