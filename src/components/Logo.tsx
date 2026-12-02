/**
 * Logo — componente reutilizável da identidade visual Cidade Express
 *
 * Variantes:
 *   <Logo />            → ícone + "Cidade / Express" (sidebar desktop)
 *   <Logo compact />    → só o badge âmbar com moto (mobile header)
 *   <Logo size="lg" />  → versão grande (login/register)
 */

interface LogoProps {
  compact?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  /** Forçar texto claro (para uso sobre fundo escuro) */
  light?: boolean;
}

// ── Ícone: badge âmbar + moto ──────────────────────────────────────────────

function LogoBadge({ size = 36 }: { size?: number }) {
  const scale = size / 100;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      {/* Badge âmbar */}
      <rect x="0" y="0" width="100" height="100" rx="22" fill="#EF9F27" />

      {/* Moto entregadora */}
      <g transform="translate(6, 6)">
        {/* Roda traseira */}
        <circle cx="20" cy="72" r="13" fill="none" stroke="white" strokeWidth="4" />
        <circle cx="20" cy="72" r="5" fill="white" />
        {/* Roda dianteira */}
        <circle cx="72" cy="72" r="13" fill="none" stroke="white" strokeWidth="4" />
        <circle cx="72" cy="72" r="5" fill="white" />
        {/* Chassi */}
        <path d="M20 72 L34 50 L52 50 L62 58 L72 58" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        {/* Guidão */}
        <path d="M62 44 L72 44 L72 58" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" />
        {/* Bloco motor */}
        <path d="M34 50 L34 62 L52 62 L52 50" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        {/* Assento */}
        <path d="M34 50 L45 42 L58 42 L62 50" fill="white" />
        {/* Baú de entrega */}
        <rect x="10" y="38" width="22" height="16" rx="3" fill="white" />
        <line x1="10" y1="44" x2="32" y2="44" stroke="#EF9F27" strokeWidth="1.5" />
        {/* Linhas de velocidade */}
        <path d="M54 28 L62 20" stroke="white" strokeWidth="2.5" strokeLinecap="round" opacity="0.75" />
        <path d="M63 28 L71 20" stroke="white" strokeWidth="2.5" strokeLinecap="round" opacity="0.5" />
        <path d="M72 28 L80 20" stroke="white" strokeWidth="2.5" strokeLinecap="round" opacity="0.3" />
      </g>
    </svg>
  );
}

// ── Logo completa (badge + wordmark) ──────────────────────────────────────

export function Logo({ compact = false, size = 'md', className = '', light = false }: LogoProps) {
  const badgeSizes = { sm: 28, md: 36, lg: 56 };
  const badgeSize  = badgeSizes[size];

  const textColor    = light ? '#FFFFFF'        : 'currentColor';
  const subtextColor = light ? 'rgba(255,255,255,0.85)' : '#EF9F27';

  const fontSizes = {
    sm: { city: '13px', express: '13px', gap: '0.5px' },
    md: { city: '14px', express: '14px', gap: '1px' },
    lg: { city: '22px', express: '22px', gap: '2px' },
  };
  const fs = fontSizes[size];

  if (compact) {
    return (
      <span className={className} aria-label="Cidade Express">
        <LogoBadge size={badgeSize} />
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-2.5 ${className}`}
      aria-label="Cidade Express"
    >
      <LogoBadge size={badgeSize} />
      <span style={{ lineHeight: 1, display: 'flex', flexDirection: 'column', gap: fs.gap }}>
        <span style={{
          fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif",
          fontSize: fs.city,
          fontWeight: 700,
          color: textColor,
          letterSpacing: '-0.3px',
          lineHeight: 1,
        }}>
          Cidade
        </span>
        <span style={{
          fontFamily: "'Inter', sans-serif",
          fontSize: fs.express,
          fontWeight: 400,
          color: subtextColor,
          lineHeight: 1,
        }}>
          Express
        </span>
      </span>
    </span>
  );
}

// ── Logo horizontal grande (para telas de auth) ───────────────────────────

export function LogoAuth() {
  return (
    <div className="flex flex-col items-center gap-3" aria-label="Cidade Express">
      <LogoBadge size={72} />
      <div className="text-center">
        <p style={{
          fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif",
          fontSize: '28px',
          fontWeight: 700,
          color: '#FFFFFF',
          letterSpacing: '-0.5px',
          lineHeight: 1.1,
        }}>
          Cidade
        </p>
        <p style={{
          fontFamily: "'Inter', sans-serif",
          fontSize: '28px',
          fontWeight: 300,
          color: 'rgba(255,255,255,0.9)',
          lineHeight: 1.1,
        }}>
          Express
        </p>
      </div>
    </div>
  );
}

export default Logo;
