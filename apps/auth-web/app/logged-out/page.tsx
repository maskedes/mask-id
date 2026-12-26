import Link from 'next/link';

export default function LoggedOut() {
  return (
    <div className="card">
      <h1>Signed out</h1>
      <p>Your M-ID session on this device has ended.</p>
      <Link href="/login" className="button">Sign in again</Link>
    </div>
  );
}
