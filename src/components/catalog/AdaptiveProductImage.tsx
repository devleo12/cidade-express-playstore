import { useEffect, useState, type ReactNode } from 'react';
import { ImageOff } from 'lucide-react';
import { cn } from '@/lib/utils';

export function AdaptiveProductImage({
  src, alt, className, fallback,
}: { src?: string | null; alt: string; className?: string; fallback?: ReactNode }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const valid = Boolean(src?.trim()) && !failed;
  return (
    <div className={cn('relative isolate h-full w-full overflow-hidden bg-muted', className)}>
      {valid ? (
        <img src={src!} alt={alt} loading="lazy" decoding="async"
          className="block h-full w-full object-cover object-center"
          onError={() => setFailed(true)} />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-muted-foreground">
          {fallback ?? <ImageOff aria-label="Imagem indisponível" className="h-7 w-7 opacity-60" />}
        </div>
      )}
    </div>
  );
}
