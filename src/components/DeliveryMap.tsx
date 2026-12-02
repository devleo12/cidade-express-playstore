"use client";

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { env } from '@/lib/env';

// Fix para o ícone padrão do Leaflet
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
});

interface Location {
  lat: number;
  lng: number;
}

interface DeliveryMapProps {
  companyLocation?: Location | null;
  clientLocation?: Location | null;
  courierLocation?: Location | null;
  center?: Location;
  zoom?: number;
  height?: string;
  showRoute?: boolean;
  approximateDestination?: Location | null;
  className?: string;
}

// Ícones personalizados
const createIcon = (color: string, emoji?: string) => {
  if (emoji) {
    return L.divIcon({
      className: 'custom-emoji-icon',
      html: `<div style="
        font-size: 28px;
        line-height: 28px;
        text-align: center;
        text-shadow: 0 2px 4px rgba(0,0,0,0.3);
      ">${emoji}</div>`,
      iconSize: [32, 32],
      iconAnchor: [16, 32],
      popupAnchor: [0, -32],
    });
  }
  
  return L.divIcon({
    className: 'custom-marker-icon',
    html: `<div style="
      width: 24px;
      height: 24px;
      background-color: ${color};
      border: 3px solid white;
      border-radius: 50%;
      box-shadow: 0 2px 6px rgba(0,0,0,0.3);
    "></div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 24],
    popupAnchor: [0, -24],
  });
};

const companyIcon = createIcon('#1e3a5f', '🏪');
const clientIcon = createIcon('#25b55e', '🏠');
const courierIcon = createIcon('#f97316', '🏍️');

export default function DeliveryMap({
  companyLocation,
  clientLocation,
  courierLocation,
  center,
  zoom = 14,
  height = '400px',
  showRoute = false,
  approximateDestination,
  className = '',
}: DeliveryMapProps) {
  const mapRef = useRef<L.Map | null>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const routeRef = useRef<L.Polyline | null>(null);
  const approximateRef = useRef<L.Polyline | null>(null);

  // Inicializar mapa
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const defaultCenter: L.LatLngExpression = center 
      ? [center.lat, center.lng] 
      : [-23.5505, -46.6333]; // São Paulo

    mapRef.current = L.map(mapContainerRef.current, {
      center: defaultCenter,
      zoom,
      zoomControl: true,
      attributionControl: true,
    });

    // Adicionar tile do OpenStreetMap
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(mapRef.current);

    // Grupo para marcadores
    markersRef.current = L.layerGroup().addTo(mapRef.current);

    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  // Atualizar marcadores
  useEffect(() => {
    if (!mapRef.current || !markersRef.current) return;

    markersRef.current.clearLayers();

    // Adicionar marcador da empresa
    if (companyLocation) {
      L.marker([companyLocation.lat, companyLocation.lng], { icon: companyIcon })
        .bindPopup('<b>🏪 Empresa</b>')
        .addTo(markersRef.current);
    }

    // Adicionar marcador do cliente
    if (clientLocation) {
      L.marker([clientLocation.lat, clientLocation.lng], { icon: clientIcon })
        .bindPopup('<b>🏠 Cliente</b>')
        .addTo(markersRef.current);
    }

    // Adicionar marcador do entregador
    if (courierLocation) {
      L.marker([courierLocation.lat, courierLocation.lng], { icon: courierIcon })
        .bindPopup('<b>🏍️ Entregador</b>')
        .addTo(markersRef.current);
    }

    // Ajustar visualização para mostrar todos os marcadores
    const locations = [
      companyLocation,
      clientLocation,
      courierLocation,
    ].filter(Boolean) as Location[];

    if (locations.length > 1 && mapRef.current) {
      const bounds = L.latLngBounds(
        locations.map(loc => [loc.lat, loc.lng] as L.LatLngTuple)
      );
      mapRef.current.fitBounds(bounds, { padding: [50, 50] });
    } else if (locations.length === 1 && mapRef.current) {
      mapRef.current.setView([locations[0].lat, locations[0].lng], zoom);
    }
  }, [companyLocation, clientLocation, courierLocation, zoom]);

  // Desenhar rota
  useEffect(() => {
    if (!showRoute || !mapRef.current || !companyLocation || !clientLocation) {
      if (routeRef.current) {
        routeRef.current.remove();
        routeRef.current = null;
      }
      return;
    }

    // Remover rota anterior
    if (routeRef.current) {
      routeRef.current.remove();
    }

    // Usar a API de routing do OSRM para obter a rota
    const routeUrl = `https://router.project-osrm.org/route/v1/driving/${companyLocation.lng},${companyLocation.lat};${clientLocation.lng},${clientLocation.lat}?overview=full&geometries=geojson`;

    fetch(routeUrl)
      .then(res => res.json())
      .then(data => {
        if (data.routes && data.routes[0]) {
          const coordinates = data.routes[0].geometry.coordinates.map(
            (coord: number[]) => [coord[1], coord[0]] as L.LatLngTuple
          );
          
          routeRef.current = L.polyline(coordinates, {
            color: '#1e3a5f',
            weight: 4,
            opacity: 0.8,
          }).addTo(mapRef.current!);
        }
      })
      .catch(err => console.error('Erro ao buscar rota:', err));
  }, [showRoute, companyLocation, clientLocation]);

  useEffect(() => {
    approximateRef.current?.remove();
    approximateRef.current = null;
    if (!mapRef.current || !courierLocation || !approximateDestination) return;
    approximateRef.current = L.polyline(
      [[courierLocation.lat, courierLocation.lng], [approximateDestination.lat, approximateDestination.lng]],
      { color: '#f97316', weight: 3, opacity: 0.7, dashArray: '8 7' },
    ).addTo(mapRef.current);
    return () => { approximateRef.current?.remove(); approximateRef.current = null; };
  }, [courierLocation, approximateDestination]);

  return (
    <div 
      ref={mapContainerRef} 
      className={`rounded-lg overflow-hidden ${className}`}
      style={{ height }}
    />
  );
}
