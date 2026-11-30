import { useEffect } from 'react';
import { useObserve } from 'expo-observe';
// WeldSocial signs in on the server's own page only (WeldID on WeldSuite EU):
// the hosted screen.
import { HostedLoginScreen } from '@weldsuite/mobile-ui/components/HostedLoginScreen';

import { useI18n } from '@/lib/i18n';
import { hideAppSplash } from '@/utils/splash';

export default function AuthorisationScreen() {
  const { markInteractive } = useObserve();
  const { t, language } = useI18n();

  useEffect(() => {
    hideAppSplash();
    markInteractive();
  }, [markInteractive]);

  return (
    <HostedLoginScreen
      logo={require('../assets/images/logo.png')}
      logoSize={{ width: 40, height: 40 }}
      appName="WeldSocial"
      subtitle={t.login.subtitle}
      language={language}
      accentColor="#8B5CF6"
    />
  );
}
