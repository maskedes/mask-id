import AuthIllustration from './AuthIllustration';

export default function AuthAside({
  title,
  body,
  imageSrc,
  imageAlt,
}: {
  title: string;
  body: string;
  imageSrc?: string;
  imageAlt?: string;
}) {
  return (
    <aside className={`auth-aside${imageSrc ? ' fill-art' : ''}`}>
      <h2 style={{ marginTop: 0 }}>{title}</h2>
      <p>{body}</p>
      <figure className="auth-aside-art">
        <AuthIllustration src={imageSrc} alt={imageAlt} />
      </figure>
    </aside>
  );
}
