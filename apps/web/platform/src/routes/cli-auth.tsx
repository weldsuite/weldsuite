import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/cli-auth/page';

// `weld login` opens this page with the code its terminal shows. A bare page
// in the signed-in member's active workspace (see CHROMELESS_WORKSPACE_PATHS).
export const Route = createFileRoute('/cli-auth')({
  validateSearch: (search: Record<string, unknown>) => ({
    code: typeof search.code === 'string' ? search.code : undefined,
  }),
  component: PageComponent,
});
