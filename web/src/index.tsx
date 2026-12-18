import '~/styles/app.css';
import { render } from '@solidjs/web';
import { AppShell } from '~/components/layout/AppShell';
import { AppRouter } from '~/router';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Root element #root not found');
}

render(() => <AppRouter>{(props) => <AppShell>{props.children}</AppShell>}</AppRouter>, root);
