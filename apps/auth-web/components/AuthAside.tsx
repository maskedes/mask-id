import AuthIllustration from './AuthIllustration';

export default function AuthAside({
  title,
  body,
}: {
  title: string;
  body: string;
}) {
  return (
    <aside className="auth-aside">
      <h2 style={{ marginTop: 0 }}>{title}</h2>
      <p>{body}</p>
      <figure className="auth-aside-art">
        <AuthIllustration />
      </figure>
    </aside>
  );
}
