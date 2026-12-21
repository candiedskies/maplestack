export function LogoMark({ size = 42 }: { size?: number }) {
  return (
    <img
      className="logo-mark"
      src="/favicon.svg"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
    />
  );
}

export function MushroomMascot({
  size = 64,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <img
      className={`mushroom-mascot ${className}`.trim()}
      src="/mascot.svg"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
    />
  );
}
