import Link from 'next/link';

const sections = [
  { key: 'profile', label: 'Profile', href: '/account/profile' },
  { key: 'preferences', label: 'Preferences', href: '/account/preferences' },
  { key: 'security', label: 'Security & safety', href: '/account/security' },
  { key: 'privacy', label: 'Data & privacy', href: '/account/privacy' },
  { key: 'space', label: 'Account Space', href: '/account/space' },
];

export default function ManagementNav({ current }: { current?: string }) {
  return (
    <nav className="management-nav" aria-label="M-ID Management sections">
      <Link href="/account" className="management-back" aria-label="Back to M-ID Management">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M15 18l-6-6 6-6" />
        </svg>
      </Link>
      {sections.map((section) => (
        <Link
          key={section.key}
          href={section.href}
          className={current === section.key ? 'active' : undefined}
        >
          {section.label}
        </Link>
      ))}
    </nav>
  );
}
