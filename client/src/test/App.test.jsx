import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';

vi.mock('../context/SocketContext.jsx', () => ({
  SocketProvider: ({ children }) => <>{children}</>,
  useSocket: () => ({ socket: null, isConnected: false }),
}));

import App from '../App.jsx';

describe('Servora Frontend App Suite', () => {
  it('renders clean staff login page without demo credentials when unauthenticated', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <App />
      </MemoryRouter>
    );

    expect(screen.getByText(/^Servora$/i)).toBeInTheDocument();
    expect(screen.getByText(/Sign in to your workspace/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Sign In$/i })).toBeInTheDocument();

    // Ensure demo credentials and autofill cards are completely removed
    expect(screen.queryByText(/One-Click Demo Credentials/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Admin@1234/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cashier@1234/i)).not.toBeInTheDocument();
  });

  it('renders dedicated Admin Portal login at /admin/login without demo credentials', () => {
    render(
      <MemoryRouter initialEntries={['/admin/login']}>
        <App />
      </MemoryRouter>
    );

    expect(screen.getByText(/Servora Admin/i)).toBeInTheDocument();
    expect(screen.getByText(/Administrator Console/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sign In to Admin Portal/i })).toBeInTheDocument();
    expect(screen.queryByText(/One-Click Demo Credentials/i)).not.toBeInTheDocument();
  });
});
