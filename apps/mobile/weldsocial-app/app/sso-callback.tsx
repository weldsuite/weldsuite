/**
 * Where the sign-in page sends the browser sheet back to
 * (`weldsocial://sso-callback`, the redirect URI registered for the
 * `weldsuite-mobile` client on WeldID). The auth session picks the code up
 * from the sheet itself; this screen only shows while that finishes, then
 * AuthGuard moves on to the app.
 */

import { View, ActivityIndicator } from 'react-native';

export default function SSOCallbackScreen() {
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#fff' }}>
      <ActivityIndicator size="large" color="#8B5CF6" />
    </View>
  );
}
