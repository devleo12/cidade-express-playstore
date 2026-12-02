export interface PrecisePosition {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
}

/** Coleta leituras reais do GPS e escolhe a de menor margem de erro. */
export function getPrecisePosition(targetAccuracy = 50, timeoutMs = 18000): Promise<PrecisePosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Geolocalização não suportada.'));
    let best: GeolocationPosition | null = null;
    let settled = false;
    let watchId = 0;
    let timer = 0;
    const finish = (error?: GeolocationPositionError) => {
      if (settled) return;
      settled = true;
      navigator.geolocation.clearWatch(watchId);
      window.clearTimeout(timer);
      if (!best) return reject(new Error(error?.message || 'Localização indisponível.'));
      resolve({ latitude: best.coords.latitude, longitude: best.coords.longitude, accuracy: best.coords.accuracy, timestamp: best.timestamp });
    };
    watchId = navigator.geolocation.watchPosition(position => {
      if (!best || position.coords.accuracy < best.coords.accuracy) best = position;
      if (position.coords.accuracy <= targetAccuracy) finish();
    }, error => {
      if (error.code === error.PERMISSION_DENIED) finish(error);
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs });
    timer = window.setTimeout(() => finish(), timeoutMs);
  });
}

export function locationAccuracyMessage(accuracy: number) {
  if (accuracy <= 30) return 'Precisão excelente';
  if (accuracy <= 80) return 'Precisão adequada';
  return `Precisão baixa (margem aproximada de ${Math.round(accuracy)} m). Vá para uma área aberta e tente novamente.`;
}
