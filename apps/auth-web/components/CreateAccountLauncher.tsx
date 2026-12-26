import Link from 'next/link';

/** Opens the full-screen create-account page instead of a popup sheet. */
export default function CreateAccountLauncher({
  returnTo = '/onboarding',
}: {
  returnTo?: string;
}) {
  return (
    <Link
      className="button secondary"
      href={`/register?return_to=${encodeURIComponent(returnTo)}`}
    >
      Create an account
    </Link>
  );
}
