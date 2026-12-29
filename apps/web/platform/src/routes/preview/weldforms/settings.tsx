import { createFileRoute } from '@tanstack/react-router';
import WeldFormsSettingsPage from '@/app/settings/apps/weldforms/page';

/** WeldForms' page in Settings → Apps, on the preview's fixtures. */
export const Route = createFileRoute('/preview/weldforms/settings')({
  component: SettingsScene,
});

function SettingsScene() {
  return (
    <div className="h-full overflow-y-auto p-6">
      <WeldFormsSettingsPage />
    </div>
  );
}
