
import { useAppAccess } from '@/hooks/use-app-access';
import { ProjectsLayoutClient } from './components/projects-layout-client';
import { WorkspaceProvider } from '@/contexts/workspace-context';
import { useI18n } from '@/lib/i18n/provider';
import { FlowModuleSkeleton } from './skeletons';

export default function ProjectsLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { t } = useI18n();
  const { isInstalled, isLoading } = useAppAccess('weldflow');

  if (isLoading) return <FlowModuleSkeleton />;
  if (!isInstalled) return <div className="flex items-center justify-center h-screen text-muted-foreground">{t.projects.layout.appNotInstalled}</div>;

  return (
    <WorkspaceProvider>
      <ProjectsLayoutClient>
        {children}
      </ProjectsLayoutClient>
    </WorkspaceProvider>
  );
}
