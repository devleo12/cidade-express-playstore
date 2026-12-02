import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

export const STORE_SECTIONS = [
  { key: 'products', label: 'Produtos', id: 'ce-products' },
  { key: 'offers', label: 'Promoções', id: 'ce-offers' },
  { key: 'reviews', label: 'Avaliações', id: 'ce-reviews' },
  { key: 'stories', label: 'Stories', id: 'ce-stories' },
  { key: 'about', label: 'Sobre', id: 'ce-about' },
] as const;

export function useStoreSections(storeId: string | undefined, ready: boolean, extrasReady: boolean) {
  const pageRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] = useState('products');
  const { hash } = useLocation();

  useLayoutEffect(() => {
    if (!ready || !pageRef.current || !headerRef.current) return;
    const page = pageRef.current;
    const header = headerRef.current;
    const appHeader = document.querySelector<HTMLElement>('[data-app-header]');
    const measure = () => {
      const appHeight = appHeader && getComputedStyle(appHeader).display !== 'none'
        ? appHeader.getBoundingClientRect().height : 0;
      page.style.setProperty('--ce-app-header-height', `${appHeight}px`);
      page.style.setProperty('--ce-store-anchor-offset', `${appHeight + header.getBoundingClientRect().height + 16}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    if (appHeader) observer.observe(appHeader);
    measure();
    return () => observer.disconnect();
  }, [ready, storeId]);

  useEffect(() => {
    if (!ready) return;
    const section = STORE_SECTIONS.find(item => hash === `#${item.id}`);
    if (!section) {
      if (!hash) setActiveSection('products');
      return;
    }
    const frame = requestAnimationFrame(() => {
      document.getElementById(section.id)?.scrollIntoView({ block: 'start', behavior: 'instant' });
      setActiveSection(section.key);
    });
    return () => cancelAnimationFrame(frame);
  }, [hash, ready, storeId, extrasReady]);

  useEffect(() => {
    if (!ready) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const offset = parseFloat(pageRef.current?.style.getPropertyValue('--ce-store-anchor-offset') || '0');
      let current: string = 'products';
      for (const section of STORE_SECTIONS) {
        const element = document.getElementById(section.id);
        if (element && element.getBoundingClientRect().top <= offset + 8) current = section.key;
      }
      setActiveSection(current);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    update();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [ready, storeId]);

  return { pageRef, headerRef, activeSection };
}
