import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Navigate,
  RouterProvider,
} from '@tanstack/react-router';
import { Options, OptionsRoute } from './options';
import './style.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

const rootRoute = createRootRoute({
  component: Options,
  notFoundComponent: () => <Navigate to="/providers" replace />,
});
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: () => <Navigate to="/providers" replace />,
});
const pageIds = ['providers', 'usage', 'prompt', 'translate', 'immersive', 'chat', 'cache', 'about'] as const;
const routes = pageIds.map((page) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path: `/${page}`,
    component: () => <OptionsRoute page={page} />,
  }),
);
const router = createRouter({
  routeTree: rootRoute.addChildren([indexRoute, ...routes]),
  history: createHashHistory(),
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>,
);
