import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { PaymentModal } from '../components/pos/PaymentModal.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

describe('PaymentModal Stripe Integration Suite', () => {
  const mockOrder = {
    _id: '67a8b9c0d1e2f3a4b5c6d7e8',
    orderNumber: 'ORD-1001',
    grandTotal: 2500,
    customerInfo: {
      name: 'Test Customer',
      phone: '0300-1234567',
      email: 'customer@test.com',
    },
  };

  it('renders Stripe payment tab and switches to Stripe view on click', () => {
    render(
      <ToastProvider>
        <PaymentModal
          isOpen={true}
          onClose={() => {}}
          orderData={mockOrder}
          currencySymbol="Rs."
        />
      </ToastProvider>
    );

    // Initial state has Cash tab selected
    expect(screen.getByText(/Settle Bill #ORD-1001/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Stripe/i })).toBeInTheDocument();

    // Click Stripe tab
    const stripeTab = screen.getByRole('button', { name: /Stripe/i });
    fireEvent.click(stripeTab);

    // Should display Stripe Checkout info and test mode badge
    expect(screen.getByText(/Stripe Checkout \(One-Time Payment\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Test Mode/i)).toBeInTheDocument();
    expect(screen.getByText(/4242 •••• •••• 4242/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pay with Stripe \(Rs\. 2,500\)/i })).toBeInTheDocument();
  });
});

