/**
 * SSO Callback: the sign-in redirect target (`{{APP_CODE}}://sso-callback`,
 * the redirect URI registered for the `weldsuite-mobile` client on WeldID).
 * The auth session picks the code up from the browser sheet itself; this
 * screen is shown briefly while that finishes, then AuthGuard redirects to
 * the main app.
 */

import { View, ActivityIndicator } from 'react-native';

export default function SSOCallbackScreen() {
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#fff' }}>
      <ActivityIndicator size="large" color="{{PRIMARY_COLOR}}" />
    </View>
  );
}
