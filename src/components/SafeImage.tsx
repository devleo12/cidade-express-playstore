import { useEffect, useState, type ImgHTMLAttributes, type ReactNode } from 'react';

interface SafeImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  fallback: ReactNode;
}

export function SafeImage({ src, alt = '', fallback, onError, loading = 'lazy', decoding = 'async', ...props }: SafeImageProps) {
  const [failed, setFailed] = useState(!src);

  useEffect(() => setFailed(!src), [src]);

  if (failed || !src) return <>{fallback}</>;

  return (
    <img
      {...props}
      src={src}
      alt={alt}
      loading={loading}
      decoding={decoding}
      onError={(event) => {
        setFailed(true);
        onError?.(event);
      }}
    />
  );
}
