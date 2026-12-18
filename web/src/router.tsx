import { createRouter, defineRoutes, intentPreload, pendingLinks } from '@solidjs/router';
import HomePage from '~/routes/home';
import { PlaceholderPage } from '~/routes/placeholder';
import SettingsPage from '~/routes/settings';

const routes = defineRoutes([
  {
    path: '/',
    component: HomePage,
  },
  {
    path: '/invoices',
    component: () => (
      <PlaceholderPage
        title="Invoices"
        phase="Phase 3"
        description="Create, manage, preview, and print immutable invoices."
      />
    ),
  },
  {
    path: '/companies',
    component: () => (
      <PlaceholderPage
        title="Companies"
        phase="Phase 2"
        description="Manage issuing businesses, logos, tax numbers, and default billing settings."
      />
    ),
  },
  {
    path: '/customers',
    component: () => (
      <PlaceholderPage
        title="Customers"
        phase="Phase 2"
        description="Manage billing clients, addresses, and tax registration details."
      />
    ),
  },
  {
    path: '/services',
    component: () => (
      <PlaceholderPage
        title="Services"
        phase="Phase 2"
        description="Manage reusable billable services and integer minor-unit rates."
      />
    ),
  },
  {
    path: '/taxes',
    component: () => (
      <PlaceholderPage
        title="Taxes"
        phase="Phase 2"
        description="Configure percentage (basis points) and fixed-amount tax definitions."
      />
    ),
  },
  {
    path: '/settings',
    component: SettingsPage,
  },
  {
    path: '*404',
    component: () => (
      <PlaceholderPage
        title="Page Not Found"
        phase="Navigation"
        description="The requested route does not exist."
      />
    ),
  },
]);

export const AppRouter = createRouter({
  routes,
  links: pendingLinks,
  preloadLinks: intentPreload(),
});

export const { paths } = AppRouter;
