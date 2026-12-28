import { useEffect } from 'react';
import { Store } from 'lucide-react';
import { useMobileNavActions } from '@/contexts/mobile-nav-context';
import { useI18n } from '@/lib/i18n/provider';

export default function AppStoreLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { t } = useI18n();
  const { setModuleInfo } = useMobileNavActions();
  const title = t.navigation.appStore;

  // The App Store has no module sidebar to name it in the phone's top bar.
  useEffect(() => {
    setModuleInfo({ name: title, icon: Store });
    return () => setModuleInfo(null);
  }, [title, setModuleInfo]);

  return <>{children}</>;
}
