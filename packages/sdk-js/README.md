# @mask-id/sdk-js

Framework-agnostic JavaScript/TypeScript client for M-ID. Implements
OAuth 2.0 Authorization Code + PKCE and OIDC UserInfo.

```ts
import { MaskIdClient, LocalStorageTokenStorage } from '@mask-id/sdk-js';

const maskId = new MaskIdClient({
  issuer: 'https://auth.example.com',
  clientId: 'my-app',
  redirectUri: 'https://app.example.com/callback',
  tokenStorage: new LocalStorageTokenStorage(),
});

await maskId.init();

// Redirect to sign-in
await maskId.signIn();

// On /callback
const tokens = await maskId.handleCallback();
const user = await maskId.getUserInfo();

// Later
const accessToken = await maskId.getAccessToken();
await maskId.signOut();
```

> For production SPAs, prefer httpOnly cookies over localStorage. The
> `TokenStorage` interface lets you plug in any secure storage.
