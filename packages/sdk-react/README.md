# @mask-id/sdk-react

React bindings for M-ID.

```tsx
import { MaskIdProvider, SignInButton, useUser } from '@mask-id/sdk-react';

const config = {
  issuer: 'https://auth.example.com',
  clientId: 'my-app',
  redirectUri: `${window.location.origin}/callback`,
};

function Profile() {
  const { user, ready } = useUser();
  if (!ready) return <p>Loading…</p>;
  return user ? <p>Hello {user.name ?? user.email}</p> : <SignInButton />;
}

export default function App() {
  return (
    <MaskIdProvider config={config}>
      <Profile />
    </MaskIdProvider>
  );
}
```

Components: `MaskIdProvider`, `RequireAuth`, `SignInButton`, `SignOutButton`.
Hooks: `useMaskId`, `useUser`.
