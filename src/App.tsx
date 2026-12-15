import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from '@frontend/packages/authentication/index';
import { AdminApp } from '@frontend/apps/admin/src/AdminApp';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 15_000,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <AdminApp />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
