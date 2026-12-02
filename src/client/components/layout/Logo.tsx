interface LogoProps {
  className?: string;
}

export function Logo({ className }: LogoProps) {
  return (
    <svg className={className} viewBox="0 0 222 72" role="img" aria-label="Altus Finance" xmlns="http://www.w3.org/2000/svg">
      <path d="M2 66 L29 4 H42 L60 44 L51 50 L35.5 16 L16 66 Z" fill="#FFFFFF" />
      <rect x="22" y="53" width="7" height="13" rx="1" fill="var(--color-brand-accent)" />
      <rect x="32" y="45" width="7" height="21" rx="1" fill="var(--color-brand-accent)" />
      <rect x="42" y="37" width="7" height="29" rx="1" fill="var(--color-brand-accent)" />
      <path d="M18 50 L50 26" stroke="var(--color-brand-accent)" strokeWidth="5" strokeLinecap="round" />
      <path d="M45 19 L60 17 L56 32 Z" fill="var(--color-brand-accent)" />
      <text
        x="72"
        y="42"
        fill="#FFFFFF"
        fontFamily="Inter, system-ui, sans-serif"
        fontSize="46"
        fontWeight="800"
        letterSpacing="-1"
      >
        ALTUS
      </text>
      <text
        x="74"
        y="67"
        fill="var(--color-brand-accent)"
        fontFamily="Inter, system-ui, sans-serif"
        fontSize="16"
        fontWeight="700"
        textLength="144"
        lengthAdjust="spacing"
      >
        FINANCE
      </text>
    </svg>
  );
}
