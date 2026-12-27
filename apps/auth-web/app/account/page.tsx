import Link from 'next/link';
import AuthIllustration from '@/components/AuthIllustration';

const sections = [
  {
    title: 'Profile',
    body: 'Your display name, first and second name, birth details and verified identities.',
    href: '/account/profile',
  },
  {
    title: 'Preferences',
    body: 'Language, time zone and the day-to-day settings for your M-ID.',
    href: '/account/preferences',
  },
  {
    title: 'Security & safety',
    body: 'Two-factor authentication, MIRP recovery, sessions and connected apps.',
    href: '/account/security',
  },
  {
    title: 'Data & privacy',
    body: 'Review the data M-ID keeps, app permissions and recovery check-ins.',
    href: '/account/privacy',
  },
  {
    title: 'Account Space',
    body: 'See how much account data is stored and what is kept only in your browser.',
    href: '/account/space',
  },
];

export default function AccountPage() {
  return (
    <div className="dashboard-grid">
      <div className="card">
        <h1>M-ID Management</h1>
        <p>Choose a section to manage your identity, privacy and account space.</p>
        <div className="management-grid">
          {sections.map((section) => (
            <Link key={section.title} href={section.href} className="management-tile">
              <span className="management-tile-text">
                <strong>{section.title}</strong>
                <span className="management-tile-copy">{section.body}</span>
              </span>
              <span className="management-tile-arrow" aria-hidden="true">
                <svg viewBox="0 0 24 24" focusable="false">
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </span>
            </Link>
          ))}
        </div>
      </div>
      <aside className="side-card side-card-art">
        <figure className="side-card-art-bg" aria-hidden="true">
          <AuthIllustration />
        </figure>
        <h2>One place for your identity</h2>
        <p>
          M-ID keeps your account settings separate from the apps you sign in to.
          Each section opens its own screen so you can manage one thing at a time.
        </p>
        <h2 style={{ marginTop: 28 }}>Privacy by design</h2>
        <p>
          Your restoration phrase, face scans and precise locations are never stored
          by M-ID. Recovery uses one-way hashes and coarse location cells only.
        </p>
      </aside>
    </div>
  );
}
