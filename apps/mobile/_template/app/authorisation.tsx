import { useEffect } from 'react';
import { useObserve } from 'expo-observe';
// Signs in on the server's own page (WeldID on WeldSuite EU): the hosted screen.
import { HostedLoginScreen } from '@weldsuite/mobile-ui/components/HostedLoginScreen';

import { hideAppSplash } from '@/utils/splash';

export default function AuthorisationScreen() {
  const { markInteractive } = useObserve();

  useEffect(() => {
    hideAppSplash();
    markInteractive();
  }, [markInteractive]);

  return (
    <HostedLoginScreen
      logo={require('../assets/images/logo.png')}
      logoSize={{ width: 40, height: 40 }}
      appName="{{APP_NAME}}"
      subtitle="{{APP_SUBTITLE}}"
      accentColor="{{PRIMARY_COLOR}}"
    />
  );
}
