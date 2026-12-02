import { useState, useCallback } from 'react';
import { getPrecisePosition } from '@/lib/precise-geolocation';

interface GeolocationState {
  latitude: number | null;
  longitude: number | null;
  city: string | null;
  state: string | null;
  address: string | null;
  addressNumber: string | null;
  neighborhood: string | null;
  postalCode: string | null;
  error: string | null;
  loading: boolean;
}

interface DeviceInfo {
  user_agent: string;
  device_id: string;
  platform: string;
  browser: string;
}

// Obter informações do dispositivo
export function getDeviceInfo(): DeviceInfo {
  const userAgent = navigator.userAgent;
  
  // Detectar plataforma
  let platform = 'unknown';
  if (userAgent.includes('Windows')) platform = 'Windows';
  else if (userAgent.includes('Mac')) platform = 'macOS';
  else if (userAgent.includes('Linux')) platform = 'Linux';
  else if (userAgent.includes('Android')) platform = 'Android';
  else if (userAgent.includes('iPhone') || userAgent.includes('iPad')) platform = 'iOS';

  // Detectar navegador
  let browser = 'unknown';
  if (userAgent.includes('Chrome')) browser = 'Chrome';
  else if (userAgent.includes('Firefox')) browser = 'Firefox';
  else if (userAgent.includes('Safari')) browser = 'Safari';
  else if (userAgent.includes('Edge')) browser = 'Edge';

  // Gerar ou obter device_id do localStorage
  let deviceId = localStorage.getItem('device_id');
  if (!deviceId) {
    deviceId = crypto.randomUUID();
    localStorage.setItem('device_id', deviceId);
  }

  return {
    user_agent: userAgent,
    device_id: deviceId,
    platform,
    browser
  };
}

// Hook para obter geolocalização
export function useGeolocation() {
  const [state, setState] = useState<GeolocationState>({
    latitude: null,
    longitude: null,
    city: null,
    state: null,
    address: null,
    addressNumber: null,
    neighborhood: null,
    postalCode: null,
    error: null,
    loading: false
  });

  const getLocation = useCallback(() => {
    return new Promise<GeolocationState>((resolve) => {
      if (!navigator.geolocation) {
        const errorState = {
          latitude: null,
          longitude: null,
          city: null,
          state: null,
          address: null,
          addressNumber: null,
          neighborhood: null,
          postalCode: null,
          error: 'Geolocalização não suportada',
          loading: false
        };
        setState(errorState);
        resolve(errorState);
        return;
      }

      setState(prev => ({ ...prev, loading: true, error: null }));

      getPrecisePosition(40, 20000).then(
        async (position) => {
          const { latitude, longitude } = position;
          
          // Tentar obter cidade/estado via reversão de geocódigo
          let city = null;
          let state = null;
          let address = null;
          let addressNumber = null;
          let neighborhood = null;
          let postalCode = null;
          
          try {
            // Usar Nominatim para reversão de geocódigo (OpenStreetMap)
            const response = await fetch(
              `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}&addressdetails=1`,
              {
                headers: {
                  'User-Agent': 'CidadeConecta/1.0'
                }
              }
            );
            
            if (response.ok) {
              const data = await response.json();
              city = data.address?.city || data.address?.town || data.address?.village || data.address?.municipality;
              state = data.address?.state_code || data.address?.state;
              address = data.address?.road || data.address?.pedestrian || data.address?.residential || null;
              addressNumber = data.address?.house_number || null;
              neighborhood = data.address?.suburb || data.address?.neighbourhood || data.address?.quarter || null;
              postalCode = data.address?.postcode || null;
              
              // Normalizar estado para 2 letras (BR)
              if (state) {
                const stateMap: Record<string, string> = {
                  'São Paulo': 'SP',
                  'Rio de Janeiro': 'RJ',
                  'Minas Gerais': 'MG',
                  'Bahia': 'BA',
                  'Rio Grande do Sul': 'RS',
                  'Paraná': 'PR',
                  'Santa Catarina': 'SC',
                  'Pernambuco': 'PE',
                  'Ceará': 'CE',
                  'Pará': 'PA',
                  'Maranhão': 'MA',
                  'Amazonas': 'AM',
                  'Espírito Santo': 'ES',
                  'Paraíba': 'PB',
                  'Rio Grande do Norte': 'RN',
                  'Alagoas': 'AL',
                  'Piauí': 'PI',
                  'Mato Grosso': 'MT',
                  'Distrito Federal': 'DF',
                  'Mato Grosso do Sul': 'MS',
                  'Goiás': 'GO',
                  'Sergipe': 'SE',
                  'Rondônia': 'RO',
                  'Tocantins': 'TO',
                  'Acre': 'AC',
                  'Amapá': 'AP',
                  'Roraima': 'RR'
                };
                state = stateMap[state] || state?.substring(0, 2).toUpperCase();
              }
            }
          } catch (geoError) {
            console.warn('[useGeolocation] Erro ao obter dados de localização:', geoError);
          }

          const newState = {
            latitude,
            longitude,
            city,
            state,
            address,
            addressNumber,
            neighborhood,
            postalCode,
            error: null,
            loading: false
          };
          
          setState(newState);
          resolve(newState);
        },
        (error) => {
          const errorState = {
            latitude: null,
            longitude: null,
            city: null,
            state: null,
            address: null,
            addressNumber: null,
            neighborhood: null,
            postalCode: null,
            error: error.message,
            loading: false
          };
          setState(errorState);
          resolve(errorState);
        }
      );
    });
  }, []);

  return {
    ...state,
    getLocation
  };
}

// Hook para rastrear sessão do usuário (combina geolocalização + device info)
export function useSessionTracker() {
  const { latitude, longitude, city, state, error, loading, getLocation } = useGeolocation();

  const trackCurrentSession = useCallback(async () => {
    // Obter localização
    const location = await getLocation();
    
    // Obter device info
    const deviceInfo = getDeviceInfo();

    // Retornar dados combinados
    return {
      latitude: location.latitude,
      longitude: location.longitude,
      city: location.city,
      state: location.state,
      device_info: deviceInfo
    };
  }, [getLocation]);

  return {
    latitude,
    longitude,
    city,
    state,
    error,
    loading,
    getLocation,
    trackCurrentSession
  };
}
