/** M-ID sign-in artwork as SVG markup wrapping an illustration image. */
export default function AuthIllustration({
  src = '/auth-illustration.webp',
  alt = 'M-ID illustration',
}: {
  src?: string;
  alt?: string;
}) {
  return (
    <svg
      viewBox="0 0 480 358"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={alt}
      preserveAspectRatio="xMidYMid slice"
    >
      <image href={src} width="480" height="358" preserveAspectRatio="xMidYMid slice" />
    </svg>
  );
}
