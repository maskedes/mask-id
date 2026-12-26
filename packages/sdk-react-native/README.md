# @mask-id/sdk-react-native

React Native bindings for M-ID using the system keychain for tokens and
ASWebAuthenticationSession / Chrome Custom Tabs via `Linking`.

```tsx
import * as SecureStore from 'expo-secure-store';
import { MaskIdNativeProvider, useMaskIdNative } from '@mask-id/sdk-react-native';

const secureStore = {
  getItem: SecureStore.getItemAsync,
  setItem: SecureStore.setItemAsync,
  deleteItem: SecureStore.deleteItemAsync,
};

function App() {
  return (
    <MaskIdNativeProvider
      config={{
        issuer: 'https://auth.example.com',
        clientId: 'my-mobile-app',
        redirectUri: 'com.example.app:/oauth/callback',
      }}
      secureStore={secureStore}
      onError={(err) => console.warn(err)}
    >
      <Profile />
    </MaskIdNativeProvider>
  );
}

function Profile() {
  const { signIn, isAuthenticated, user, handleCallbackUrl } = useMaskIdNative();
  // In your linking handler:
  // useEffect(() => {
  //   const sub = Linking.addEventListener('url', ({ url }) => void handleCallbackUrl(url));
  //   return () => sub.remove();
  // }, []);
  return isAuthenticated ? <Text>Hi {user?.name}</Text> : <Button title="Sign in" onPress={() => void signIn()} />;
}
```

Register your custom scheme (e.g. `com.example.app`) as a redirect URI for a
`native` client in the developer portal. Never store tokens in AsyncStorage.
