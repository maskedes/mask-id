import Link from 'next/link';
import SignInLauncher from '@/components/SignInLauncher';
import CreateAccountLauncher from '@/components/CreateAccountLauncher';

const features = [
  { title: 'Identity', body: 'Registration, login, verified M-ID & phone, and profile management.' },
  { title: 'Security', body: 'Argon2id passwords, TOTP MFA, recovery codes, and device session control.' },
  { title: 'SSO', body: 'One M-ID account across HomeStore UG, NusicPlayer and Envoy.' },
  { title: 'OAuth 2.0 / OIDC', body: 'Authorization code + PKCE, ID tokens, UserInfo, discovery and JWKS.' },
  { title: 'Developer portal', body: 'Register apps, get client IDs and secrets, manage redirect URIs and scopes.' },
  { title: 'Admin portal', body: 'Review applications, moderate tenants and users, and inspect the audit trail.' },
];

export default function Home() {
  return (
    <div className="split">
      <div className="card">
        <h1>One account. Every app.</h1>
        <p>
          M-ID is your independent identity provider — for your own applications
          and for external developers. Sign in once, then move between applications
          with a verified identity token.
        </p>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <SignInLauncher />
          <CreateAccountLauncher />
          <Link href="/developer" className="button secondary">Developer portal</Link>
          <Link href="/admin" className="button secondary">Admin portal</Link>
        </div>

        <h2>Platform sectors</h2>
        <div className="grid-stats">
          {features.map((feature) => (
            <div className="stat" key={feature.title}>
              <div className="stat-value" style={{ fontSize: 16 }}>{feature.title}</div>
              <p style={{ margin: '8px 0 0', fontSize: 13 }}>{feature.body}</p>
            </div>
          ))}
        </div>
      </div>

      <aside className="side-card">
        <h2>Trusted by your apps</h2>
        <p>First-party apps share one secure identity. External apps ask for permission first.</p>
        <div className="app-chips">
          <span className="app-chip">HomeStore UG</span>
          <span className="app-chip">NusicPlayer</span>
          <span className="app-chip">Envoy</span>
          <span className="app-chip">External apps</span>
        </div>
        <h2 style={{ marginTop: 28 }}>Privacy by design</h2>
        <p>
          Tokens are short-lived, refresh tokens rotate, and every grant is visible
          in your dashboard. Revoke access at any time.
        </p>
        <p style={{ fontSize: 12, opacity: 0.8 }}>
          OAuth 2.0 · OpenID Connect · PKCE · ES256 JWKS · Argon2id
        </p>
      </aside>
    </div>
  );
}
